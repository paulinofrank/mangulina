import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import documents from "./projectDocuments.generated.json";

export function registerProjectDocuments(server: McpServer) {
  const metadata = documents.map(({ path, title, uri, sha256, context, references }) => ({ path, title, uri, sha256, context, references, mimeType: "text/markdown" }));
  const documentPath = z.enum(documents.map(document => document.path) as [string, ...string[]]);
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  for (const document of documents) {
    server.registerResource(document.path, document.uri, {
      title: document.title,
      description: `Read-only bundled project document: ${document.path}. ${document.context} SHA-256: ${document.sha256}`,
      mimeType: "text/markdown",
    }, async () => ({ contents: [{ uri: document.uri, mimeType: "text/markdown", text: document.text }] }));
  }
  server.registerTool("list_project_documents", {
    description: "List the bundled Mangulina rules and linked reference documents, exact paths, MCP resource URIs, content hashes and reference availability. Read AGENTS.md first. Documents reflect this server release. Historical reports are context, never authorization to repeat writes. Missing or unbundled references are explicitly marked; ask the editor if required. This grants no write or publication permission.",
    inputSchema: z.object({}).strict(), annotations,
  }, async () => ({ content: [{ type: "text", text: JSON.stringify({ documents: metadata }) }] }));
  server.registerTool("read_project_document", {
    description: "Read one allowlisted Mangulina project document by its exact path from list_project_documents. No arbitrary file access. Before editorial work read applicable governance/workflow documents. Muse still requires owner approval for ALL publishing, deletions and published/shared-record changes, even where a document describes a broader permission for other workflows. If rules conflict or a required linked document is unavailable, ask the editor before the affected action.",
    inputSchema: z.object({ path: documentPath }).strict(), annotations,
  }, async ({ path }) => {
    const document = documents.find(item => item.path === path);
    if (!document) return { isError: true, content: [{ type: "text", text: "Project document is not available." }] };
    return { content: [{ type: "text", text: JSON.stringify({ ...document, mimeType: "text/markdown" }) }] };
  });
}
