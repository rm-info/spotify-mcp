import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { createHttpServer } from "../../src/http/http-server.ts";
import { hashPassword } from "../../src/http/password.ts";
import { type Harness, startHarness } from "../support/harness.ts";

const PASSWORD = "correct horse battery";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

interface TokenReply {
  access_token: string;
  refresh_token: string;
  error?: string;
}

describe("HTTP server with OAuth (integration)", () => {
  let harness: Harness;
  let server: Server;
  let base: string;
  let clientId: string;

  const form = (body: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    redirect: "manual",
  });

  async function authorize(password: string, challenge: string): Promise<Response> {
    return fetch(
      `${base}/authorize`,
      form({
        client_id: clientId,
        redirect_uri: CALLBACK,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "xyz",
        password,
        action: "allow",
      }),
    );
  }

  async function login(): Promise<TokenReply> {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = await authorize(PASSWORD, challenge);
    const code = new URL(redirect.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const response = await fetch(
      `${base}/token`,
      form({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_verifier: verifier,
      }),
    );
    return (await response.json()) as TokenReply;
  }

  before(async () => {
    harness = await startHarness();
    harness.fake.on("GET", "/me/player/devices", () => ({
      body: {
        devices: [{ id: "d1", name: "OnePlus", type: "Smartphone", is_active: true, volume_percent: 50 }],
      },
    }));
    await harness.storage.password.write(await hashPassword(PASSWORD));
    server = createHttpServer(harness.context, { publicUrl: new URL("https://spotify.example.ts.net") });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server.close();
    await harness.close();
  });

  it("answers an anonymous MCP call with 401 and a resource metadata pointer", async () => {
    const response = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
    assert.equal(response.status, 401);
    assert.equal(
      response.headers.get("www-authenticate"),
      'Bearer resource_metadata="https://spotify.example.ts.net/.well-known/oauth-protected-resource/mcp"',
    );
  });

  it("publishes discovery metadata that points at itself", async () => {
    const resource = (await (
      await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
    ).json()) as Record<string, unknown>;
    assert.equal(resource["resource"], "https://spotify.example.ts.net/mcp");
    assert.deepEqual(resource["authorization_servers"], ["https://spotify.example.ts.net"]);
    const server = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<
      string,
      unknown
    >;
    assert.equal(server["registration_endpoint"], "https://spotify.example.ts.net/register");
    assert.deepEqual(server["code_challenge_methods_supported"], ["S256"]);
  });

  it("registers only clients that redirect to Claude", async () => {
    const bad = await fetch(`${base}/register`, {
      method: "POST",
      body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }),
    });
    assert.equal(bad.status, 400);

    const good = await fetch(`${base}/register`, {
      method: "POST",
      body: JSON.stringify({ redirect_uris: [CALLBACK], client_name: "Claude" }),
    });
    assert.equal(good.status, 201);
    clientId = ((await good.json()) as { client_id: string }).client_id;
  });

  it("shows the consent page and rejects a wrong password", async () => {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: CALLBACK,
      response_type: "code",
      code_challenge: "abc",
      code_challenge_method: "S256",
    });
    const pageResponse = await fetch(`${base}/authorize?${params.toString()}`);
    assert.equal(pageResponse.status, 200);
    assert.match(await pageResponse.text(), /claude\.ai/);

    const wrong = await authorize("nope", "abc");
    assert.equal(wrong.status, 401);
  });

  it("issues tokens for the right password and PKCE verifier, and rejects a reused code", async () => {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = await authorize(PASSWORD, challenge);
    assert.equal(redirect.status, 302);
    const location = new URL(redirect.headers.get("location") ?? "");
    assert.equal(location.origin + location.pathname, CALLBACK);
    assert.equal(location.searchParams.get("state"), "xyz");
    const code = location.searchParams.get("code") ?? "";

    const exchange = {
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: CALLBACK,
      code_verifier: "wrong-verifier",
    };
    const badVerifier = await fetch(`${base}/token`, form(exchange));
    assert.equal(badVerifier.status, 400);
    // The failed attempt burned the code.
    const reused = await fetch(`${base}/token`, form({ ...exchange, code_verifier: verifier }));
    assert.equal(((await reused.json()) as TokenReply).error, "invalid_grant");

    const tokens = await login();
    assert.ok(tokens.access_token.length > 20);
  });

  it("serves MCP tools to a bearer of a valid access token, without the CLI-only login tool", async () => {
    const { access_token } = await login();
    const client = new Client({ name: "http-test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${access_token}` } },
      }),
    );
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(names.includes("play"));
    assert.ok(!names.includes("authenticate"));

    const result = await client.callTool({ name: "devices", arguments: {} });
    assert.match(JSON.stringify(result.content), /OnePlus/);
    await client.close();
  });

  it("rotates refresh tokens: each one works once", async () => {
    const { refresh_token } = await login();
    const refresh = { grant_type: "refresh_token", refresh_token, client_id: clientId };
    const first = await fetch(`${base}/token`, form(refresh));
    assert.equal(first.status, 200);
    const next = (await first.json()) as TokenReply;
    assert.notEqual(next.refresh_token, refresh_token);
    const second = await fetch(`${base}/token`, form(refresh));
    assert.equal(((await second.json()) as TokenReply).error, "invalid_grant");
  });

  it("locks the consent page after repeated wrong passwords", async () => {
    let last: Response | undefined;
    for (let attempt = 0; attempt < 6; attempt++) last = await authorize("still wrong", "abc");
    assert.equal(last?.status, 429);
    assert.equal((await authorize(PASSWORD, "abc")).status, 429);
  });
});
