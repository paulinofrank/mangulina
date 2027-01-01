import assert from "node:assert/strict";
import test from "node:test";
import { request as httpRequest } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMuseServer } from "../../src/lib/muse/server";
import { createMuseHttpServer } from "../../src/lib/muse/http";
import { MuseService } from "../../src/lib/muse/service";
import { artistId, fixture, manifest } from "./fixtureStore";
import { resolve } from "node:path";

test("stdio transport interoperates with an actual spawned MCP client/server pair", async () => {
  const client = new Client({ name: "muse-stdio-fixture", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve("node_modules/tsx/dist/cli.mjs"), "--tsconfig", resolve("tsconfig.muse.json"), resolve("tests/muse/stdioFixture.ts")], stderr: "pipe" });
  try {
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 11);
    const read = await client.callTool({ name: "get_record", arguments: { kind: "artists", id: artistId } });
    assert.equal(read.isError, undefined);
  } finally { await client.close(); }
});

test("official MCP client discovers only permitted tools and can create/edit drafts", async () => {
  const store = fixture(); const service = new MuseService(store, undefined, "legacy");
  const server = createMuseServer(service);
  const client = new Client({ name: "muse-local-fixture", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ["create_draft", "edit_draft", "get_record", "list_approval_requests", "request_owner_approval", "search_records", "list_project_documents", "read_project_document", "prepare_artist_photo_upload", "submit_artist_photo", "flag_duplicate_artist"].sort());
    assert.ok(tools.every(tool => tool.inputSchema.type === "object"));
    const created = await client.callTool({ name: "create_draft", arguments: { kind: "artists", data: { name: "MCP fixture", slug: "mcp-fixture" }, ...manifest("name", "slug", "identity_checked", "dominican_origin") } });
    assert.equal(created.isError, undefined);
    const current = await service.get("artists", artistId);
    const edited = await client.callTool({ name: "edit_draft", arguments: { kind: "artists", id: artistId, expectedRevision: current.revision, patch: { name: "MCP correction" }, ...manifest("name") } });
    assert.equal(edited.isError, undefined);
    assert.equal(store.read("artists", artistId)?.name, "MCP correction");
    const forbidden = await client.callTool({ name: "edit_draft", arguments: { kind: "artists", id: artistId, expectedRevision: current.revision, patch: { status: "published" }, ...manifest("status") } });
    assert.equal(forbidden.isError, true);
    const unknown = await client.callTool({ name: "approve_request", arguments: {} });
    assert.equal(unknown.isError, true);
  } finally { await client.close(); await server.close(); }
});

test("HTTP transport works with the official client; auth, origins, hosts and methods fail closed", async () => {
  const service = new MuseService(fixture());
  const token = "fixture-only-not-a-real-credential-123456789";
  const http = createMuseHttpServer(service, token);
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/mcp`;
  const client = new Client({ name: "muse-http-fixture", version: "1.0.0" });
  try {
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    assert.equal((await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: "https://untrusted.example" } })).status, 403);
    const hostileHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, Host: "untrusted.example" } }, response => { response.resume(); resolve(response.statusCode); });
      req.on("error", reject); req.end();
    });
    assert.equal(hostileHostStatus, 403);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status, 405);
    assert.equal((await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{" })).status, 400);
    assert.equal((await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "x".repeat(1_048_577) })).status, 413);
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const tools = await client.listTools();
    assert.equal(tools.tools.length, 11);
    const read = await client.callTool({ name: "get_record", arguments: { kind: "artists", id: artistId } });
    assert.equal(read.isError, undefined);
  } finally {
    await client.close();
    http.closeAllConnections();
    await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
  }
});

test("HTTP rate limits are bounded and checked before tool execution", async () => {
  const token = "fixture-only-not-a-real-credential-123456789";
  const http = createMuseHttpServer(new MuseService(fixture()), token);
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  const address = http.address(); assert.ok(address && typeof address === "object");
  try {
    for (let i = 0; i < 60; i++) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{" });
      assert.equal(response.status, 400);
    }
    const response = await fetch(`http://127.0.0.1:${address.port}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 429);
  } finally {
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  }
});
