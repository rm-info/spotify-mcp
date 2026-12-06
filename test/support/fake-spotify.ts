import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { text as readText } from "node:stream/consumers";

import type { Endpoints } from "../../src/config/endpoints.ts";

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  authorization: string | undefined;
  /** Parsed JSON body. */
  body: unknown;
  /** Parsed form body (the accounts service takes form posts). */
  form: Record<string, string> | undefined;
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export type Route = (request: RecordedRequest) => Reply;

/**
 * A local stand-in for api.spotify.com and accounts.spotify.com: answers from registered
 * routes and records every request. One-shot replies take precedence over standing routes.
 */
export class FakeSpotify {
  readonly requests: RecordedRequest[] = [];
  private readonly routes = new Map<string, Route>();
  private readonly onceReplies = new Map<string, Reply[]>();
  private readonly server: Server;
  private issuedTokens = 0;

  constructor() {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    // Like Spotify: a code exchange issues a refresh token, a refresh usually does not rotate it.
    this.on("POST", "/api/token", (request) => {
      this.issuedTokens += 1;
      const isCodeGrant = request.form?.["grant_type"] === "authorization_code";
      return {
        body: {
          access_token: `access-${this.issuedTokens}`,
          expires_in: 3600,
          scope: "all",
          ...(isCodeGrant && { refresh_token: `refresh-${this.issuedTokens}` }),
        },
      };
    });
  }

  on(method: string, path: string, route: Route): this {
    this.routes.set(`${method} ${path}`, route);
    return this;
  }

  once(method: string, path: string, reply: Reply): this {
    const key = `${method} ${path}`;
    this.onceReplies.set(key, [...(this.onceReplies.get(key) ?? []), reply]);
    return this;
  }

  /** Requests to the Web API (everything under /v1), with the prefix removed. */
  apiRequests(): RecordedRequest[] {
    return this.requests
      .filter((request) => request.path.startsWith("/v1/"))
      .map((request) => ({ ...request, path: request.path.slice("/v1".length) }));
  }

  tokenRequests(): RecordedRequest[] {
    return this.requests.filter((request) => request.path === "/api/token");
  }

  async start(): Promise<Endpoints> {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    const address = this.server.address();
    if (address === null || typeof address === "string") throw new Error("fake: not listening on TCP");
    const base = `http://127.0.0.1:${address.port}`;
    return { apiBaseUrl: `${base}/v1`, accountsBaseUrl: base };
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    this.server.close();
    await once(this.server, "close");
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://fake");
    const text = await readText(req);
    const isForm = req.headers["content-type"]?.includes("application/x-www-form-urlencoded") === true;
    const request: RecordedRequest = {
      method: req.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      authorization: req.headers.authorization,
      body: text && !isForm ? JSON.parse(text) : undefined,
      form: isForm ? Object.fromEntries(new URLSearchParams(text)) : undefined,
    };
    this.requests.push(request);

    const reply = this.reply(request);
    const status = reply.status ?? 200;
    const payload = reply.body === undefined ? "" : JSON.stringify(reply.body);
    res.writeHead(status, { ...(payload ? { "Content-Type": "application/json" } : {}), ...reply.headers });
    res.end(payload);
  }

  private reply(request: RecordedRequest): Reply {
    const apiPath = request.path.startsWith("/v1/") ? request.path.slice("/v1".length) : request.path;
    const key = `${request.method} ${apiPath}`;
    const queued = this.onceReplies.get(key)?.shift();
    if (queued) return queued;
    const route = this.routes.get(key);
    if (route) return route(request);
    return { status: 404, body: { error: { status: 404, message: `fake: no route for ${key}` } } };
  }
}
