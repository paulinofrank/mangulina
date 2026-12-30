import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { hasMuseToken, isTrustedMuseHost, type MuseEnvironment } from "./config";
import { createMuseServer } from "./server";
import type { MuseService } from "./service";

const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
export function createRemoteMuseHandler(getService: () => MuseService, env: MuseEnvironment = process.env) {
  // Per-instance limits; the shared DB transaction lock also bounds writers
  // across instances. This is not claimed as a distributed rate limiter.
  let windowStart = Date.now();
  let requests = 0;
  let active = 0;
  return async (request: Request): Promise<Response> => {
    const reply = (status: number, error: string, extra: Record<string, string> = {}) => Response.json({ error }, { status, headers: { ...NO_STORE, ...extra } });
    const url = new URL(request.url);
    if (!isTrustedMuseHost(url, env)) return reply(403, "Untrusted MCP host.");
    const origin = request.headers.get("origin");
    if (origin && ![url.origin, "https://muse.ai", "https://www.muse.ai"].includes(origin)) return reply(403, "Untrusted MCP origin.");
    const token = env.MANGULINA_MCP_TOKEN;
    if (!token || token.length < 32) return reply(503, "MCP authentication has not been configured.");
    if (!hasMuseToken(request.headers.get("authorization") ?? undefined, token)) {
      return reply(401, "A dedicated MCP bearer credential is required.", { "WWW-Authenticate": 'Bearer realm="Mangulina MCP"' });
    }
    if (request.method !== "POST") return reply(405, "Use POST for Streamable HTTP.", { Allow: "POST" });
    if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); requests = 0; }
    if (++requests > 60 || active >= 4) return reply(429, "MCP request limit reached.", { "Retry-After": "60" });
    if (Number(request.headers.get("content-length") ?? 0) > 1_048_576) return reply(413, "MCP request is too large.");
    active++;
    let server: ReturnType<typeof createMuseServer> | undefined;
    try {
      // Backend construction happens after authentication. A browser admin
      // session alone never grants MCP access or vice versa.
      server = createMuseServer(getService());
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 1_048_576,
      });
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      for (const [name, value] of Object.entries(NO_STORE)) response.headers.set(name, value);
      return response;
    } catch { return reply(503, "The MCP backend is unavailable. No automatic write retry was attempted."); }
    finally { await server?.close(); active--; }
  };
}
