import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMuseServer } from "../../src/lib/muse/server";
import { createRemoteMuseHandler } from "../../src/lib/muse/remote";
import { MuseService } from "../../src/lib/muse/service";
import documents from "../../src/lib/muse/projectDocuments.generated.json";

test("resources and fallback tools return all exact allowlisted documents without catalog access", async () => {
  // Any accidental catalog method access fails this test; no database is used.
  const service = new Proxy({} as MuseService, { get() { throw new Error("Unexpected catalog access"); } });
  const server = createMuseServer(service);
  const client = new Client({ name: "document-check", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    const { resources } = await client.listResources();
    assert.equal(resources.length, 55);
    assert.deepEqual(resources.map(resource => resource.uri).sort(), documents.map(document => document.uri).sort());
    const listed = await client.callTool({ name: "list_project_documents", arguments: {} });
    assert.equal(listed.isError, undefined);
    const list = JSON.parse((listed.content as Array<{ text: string }>)[0].text).documents;
    assert.equal(list.length, 55);
    for (const document of documents) {
      const source = readFileSync(document.path, "utf8");
      assert.equal(document.text, source, `${document.path}: regenerate stale bundle`);
      assert.equal(document.sha256, createHash("sha256").update(source).digest("hex"));
      const resource = await client.readResource({ uri: document.uri });
      assert.ok("text" in resource.contents[0]);
      assert.equal(resource.contents[0].text, source);
      const result = await client.callTool({ name: "read_project_document", arguments: { path: document.path } });
      assert.equal(result.isError, undefined);
      const data = JSON.parse((result.content as Array<{ text: string }>)[0].text);
      assert.equal(data.text, source);
      assert.equal(data.sha256, document.sha256);
      for (const reference of document.references) {
        assert.equal(reference.available, documents.some(item => item.path === reference.path));
        if (!reference.available) assert.ok("reason" in reference);
        // Tool notes and roadmap files are deliberately outside the bundle. Shared
        // knowledge is allowed only for the one reviewed reference in AGENTS.md.
        const excluded = [".github/copilot-instructions.md", "CLAUDE.md", "GEMINI.md", "ROADMAP.md", "VERSION.md"].includes(reference.path);
        const shared = "external" in reference && reference.external === true;
        if (shared) {
          assert.deepEqual([document.path, reference.reference], ["AGENTS.md", "CURRENT_MEMORY.md"]);
          assert.match(reference.reason ?? "", /Mangulina_Knowledge folder on Google Drive/);
          assert.doesNotMatch(reference.reason ?? "", /Missing/);
        }
        assert.ok(reference.available || excluded || shared, `Unresolved editorial reference in ${document.path}: ${reference.reference}`);
      }
    }
    for (const path of [".env.local", "../../MANGULINA_MCP_TOKEN.txt", "docs/../.env", "CURRENT_MEMORY.md", "external:Mangulina_Knowledge/For_*/CURRENT_MEMORY.md", ".github/copilot-instructions.md", "C:/Mangulina/package.json", "docs/not-bundled.md"]) {
      const result = await client.callTool({ name: "read_project_document", arguments: { path } });
      assert.equal(result.isError, true);
    }
    await assert.rejects(client.readResource({ uri: "mangulina://project/.env.local" }));
    const { tools } = await client.listTools();
    assert.ok(tools.filter(tool => tool.name.endsWith("project_document") || tool.name === "list_project_documents").every(tool => tool.annotations?.readOnlyHint === true));
  } finally { await client.close(); await server.close(); }
});

test("linked editorial documents are available through authenticated remote MCP", async () => {
  const service = new Proxy({} as MuseService, { get() { throw new Error("Unexpected catalog access"); } });
  const token = "fixture-documents-only-not-a-credential-12345";
  const handler = createRemoteMuseHandler(() => service, { MANGULINA_MCP_TOKEN: token });
  const client = new Client({ name: "linked-document-check", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://mangulina.do/api/mcp"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (input, init) => handler(input instanceof Request ? input : new Request(String(input), init)),
  }));
  try {
    assert.equal((await client.listResources()).resources.length, 55);
    const path = "docs/reports/phases/PHASE-1.5-REPORT.md";
    const result = await client.callTool({ name: "read_project_document", arguments: { path } });
    assert.ok(!result.isError);
    const document = JSON.parse((result.content as Array<{ text: string }>)[0].text);
    assert.equal(document.text, readFileSync(path, "utf8"));
    const resource = await client.readResource({ uri: document.uri });
    assert.ok("text" in resource.contents[0]);
    assert.equal(resource.contents[0].text, document.text);
    const listed = await client.callTool({ name: "list_project_documents", arguments: {} });
    const list = JSON.parse((listed.content as Array<{ text: string }>)[0].text).documents;
    const historical = list.find((item: { path: string }) => item.path === "docs/architecture/JLG_RECORDING_VERSION_REVIEW_MANIFEST.md");
    assert.match(historical.context, /Historical.*not current authorization/);
    assert.ok(list.some((item: { references: Array<{ available: boolean }> }) => item.references.some(ref => !ref.available)));
  } finally { await client.close(); }
});
