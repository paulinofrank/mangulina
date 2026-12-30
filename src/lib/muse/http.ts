import { createServer, type IncomingMessage } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { hasMuseToken } from "./config";
import { createMuseServer } from "./server";
import type { MuseService } from "./service";

export function createMuseHttpServer(service: MuseService, token: string) {
  if (token.length < 32) throw new Error("A human must configure MANGULINA_MCP_TOKEN (at least 32 characters) before starting HTTP mode.");
  let windowStart = Date.now();
  let requests = 0;
  let active = 0;
  return createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const address = request.socket.localAddress;
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? "")) {
      response.writeHead(403).end(); return;
    }
    const port = request.socket.localPort;
    if (![ `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}` ].includes(request.headers.host ?? "")) {
      response.writeHead(403).end(); return;
    }
    const origin = request.headers.origin;
    if (origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`].includes(origin)) {
      response.writeHead(403).end(); return;
    }
    if (request.url !== "/mcp") { response.writeHead(404).end(); return; }
    if (!hasMuseToken(request.headers.authorization, token)) {
      response.setHeader("WWW-Authenticate", 'Bearer realm="mangulina-muse-local"');
      response.writeHead(401).end(); return;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST"); response.writeHead(405).end(); return;
    }
    if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); requests = 0; }
    if (++requests > 60 || active >= 4) {
      response.setHeader("Retry-After", "60"); response.writeHead(429).end(); return;
    }
    active++;
    const server = createMuseServer(service);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 1_048_576 });
    try {
      const body = await readBody(request);
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      if (!response.headersSent) response.writeHead(error instanceof BodyError ? error.status : 500).end();
    } finally {
      await server.close();
      active--;
    }
  });
}

class BodyError extends Error { constructor(readonly status: number) { super("Invalid request body."); } }
async function readBody(request: IncomingMessage) {
  if (!request.headers["content-type"]?.toLowerCase().includes("application/json")) throw new BodyError(415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_048_576) throw new BodyError(413);
    chunks.push(buffer);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
  catch { throw new BodyError(400); }
}
