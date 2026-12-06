import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { AppContext } from "../app-context.ts";
import { createMcpServer } from "../server.ts";
import { OAuthServer, type Reply } from "./oauth-server.ts";

const MAX_BODY_BYTES = 1024 * 1024;

export interface HttpServerOptions {
  /** The public HTTPS origin Claude connects to, e.g. https://raspberrypi.your-tailnet.ts.net */
  publicUrl: URL;
  log?: (line: string) => void;
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLarge());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function send(res: ServerResponse, reply: Reply): void {
  const headers: Record<string, string> = { ...reply.headers };
  let payload: string | undefined;
  if (typeof reply.body === "string") {
    headers["Content-Type"] = "text/html; charset=utf-8";
    payload = reply.body;
  } else if (reply.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(reply.body);
  }
  res.writeHead(reply.status, headers).end(payload);
}

/** Serves the MCP endpoint at /mcp behind the built-in OAuth server. */
export function createHttpServer(
  context: AppContext,
  { publicUrl, log = () => undefined }: HttpServerOptions,
): Server {
  const oauth = new OAuthServer(context.storage, publicUrl);
  const unauthorized: Reply = {
    status: 401,
    headers: { "WWW-Authenticate": `Bearer resource_metadata="${oauth.resourceMetadataUrl}"` },
    body: { error: "invalid_token" },
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", oauth.issuer);
    const method = req.method ?? "GET";
    const path = url.pathname;

    if (method === "GET" && path.startsWith("/.well-known/oauth-protected-resource")) {
      send(res, oauth.protectedResourceMetadata());
      return;
    }
    if (method === "GET" && path === "/.well-known/oauth-authorization-server") {
      send(res, oauth.authorizationServerMetadata());
      return;
    }
    if (method === "POST" && path === "/register") {
      let body: unknown;
      try {
        body = JSON.parse(await readBody(req));
      } catch (error) {
        if (error instanceof BodyTooLarge) throw error;
        body = undefined;
      }
      send(res, await oauth.register(body));
      return;
    }
    if (path === "/authorize" && method === "GET") {
      send(res, await oauth.authorizePage(url.searchParams));
      return;
    }
    if (path === "/authorize" && method === "POST") {
      send(res, await oauth.authorizeSubmit(new URLSearchParams(await readBody(req))));
      return;
    }
    if (path === "/token" && method === "POST") {
      send(res, await oauth.token(new URLSearchParams(await readBody(req))));
      return;
    }
    if (path === "/mcp") {
      if (!(await oauth.verifyAccess(req.headers.authorization))) {
        send(res, unauthorized);
        return;
      }
      await handleMcp(req, res);
      return;
    }
    if (method === "GET" && path === "/health") {
      send(res, { status: 200, body: { ok: true } });
      return;
    }
    send(res, { status: 404, body: { error: "not_found" } });
  }

  /** Stateless Streamable HTTP: a fresh server and transport per request, sharing the app context. */
  async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let parsed: unknown;
    if (req.method === "POST") {
      try {
        parsed = JSON.parse(await readBody(req));
      } catch (error) {
        if (error instanceof BodyTooLarge) throw error;
        send(res, {
          status: 400,
          body: { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null },
        });
        return;
      }
    }
    const server = createMcpServer(context, { authTools: false });
    const transport = new StreamableHTTPServerTransport({}); // no sessionIdGenerator: stateless;
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, parsed);
  }

  return createServer((req, res) => {
    const started = Date.now();
    res.on("finish", () => {
      // Never log query strings: they carry OAuth codes and state.
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      log(`${req.method ?? "?"} ${path} ${res.statusCode} ${Date.now() - started}ms`);
    });
    route(req, res).catch((error: unknown) => {
      const tooLarge = error instanceof BodyTooLarge;
      if (!tooLarge) log(`error: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent)
        send(res, { status: tooLarge ? 413 : 500, body: { error: tooLarge ? "too_large" : "server_error" } });
      else res.end();
    });
  });
}
