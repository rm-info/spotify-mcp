import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";

import { CLIENT_ID, type Harness, startHarness } from "../support/harness.ts";

const PROFILE = { id: "user1", display_name: "Test User" };

describe("token handling (integration)", () => {
  let harness: Harness;

  afterEach(async () => {
    await harness.close();
  });

  it("refreshes an expired token before calling the API and persists the new one", async () => {
    harness = await startHarness({ expiresAt: Date.now() - 1000 });
    harness.fake.on("GET", "/me/player", () => ({ status: 204 }));

    const reply = await harness.call("now_playing");

    assert.equal(reply.isError, false);
    const [grant] = harness.fake.tokenRequests();
    assert.deepEqual(grant?.form, {
      grant_type: "refresh_token",
      refresh_token: "refresh-initial",
      client_id: CLIENT_ID,
    });
    assert.equal(harness.fake.apiRequests()[0]?.authorization, "Bearer access-1");
    const stored = await harness.storage.token.read();
    assert.equal(stored?.accessToken, "access-1");
    assert.equal(stored.refreshToken, "refresh-initial", "keeps the refresh token Spotify did not rotate");
  });

  it("forces one refresh after a 401 and retries the request", async () => {
    harness = await startHarness();
    harness.fake
      .once("GET", "/me/player", { status: 401, body: { error: { status: 401, message: "expired" } } })
      .on("GET", "/me/player", () => ({ status: 204 }));

    const reply = await harness.call("now_playing");

    assert.equal(reply.isError, false);
    assert.deepEqual(
      harness.fake.apiRequests().map((request) => request.authorization),
      ["Bearer access-initial", "Bearer access-1"],
    );
    assert.equal(harness.fake.tokenRequests().length, 1);
  });

  it("asks the model to re-authenticate when the refresh token is revoked", async () => {
    harness = await startHarness({ expiresAt: 0 });
    harness.fake.once("POST", "/api/token", {
      status: 400,
      body: { error: "invalid_grant", error_description: "Refresh token revoked" },
    });

    const reply = await harness.call("now_playing");

    assert.equal(reply.isError, true);
    assert.match(reply.text, /Refresh token revoked/);
    assert.match(reply.text, /authenticate/);
  });

  it("tells the model to log in when no token is stored", async () => {
    harness = await startHarness(null);
    const reply = await harness.call("search", { query: "anything" });
    assert.equal(reply.isError, true);
    assert.match(reply.text, /Not logged in/);
    assert.equal(harness.fake.requests.length, 0);
  });
});

describe("PKCE login (integration)", () => {
  let harness: Harness;
  let previousRedirect: string | undefined;

  beforeEach(async () => {
    previousRedirect = process.env["SPOTIFY_REDIRECT_URI"];
    process.env["SPOTIFY_REDIRECT_URI"] = `http://127.0.0.1:${await freePort()}/callback`;
    harness = await startHarness(null);
    harness.fake.on("GET", "/me", () => ({ body: PROFILE }));
  });

  afterEach(async () => {
    if (previousRedirect === undefined) delete process.env["SPOTIFY_REDIRECT_URI"];
    else process.env["SPOTIFY_REDIRECT_URI"] = previousRedirect;
    await harness.close();
  });

  it("exchanges the callback code with a verifier matching the challenge and stores the token", async () => {
    const pending = await harness.context.login.start();
    const authorize = new URL(pending.url);
    const redirectUri = authorize.searchParams.get("redirect_uri") ?? "";
    const state = authorize.searchParams.get("state") ?? "";
    assert.equal(authorize.searchParams.get("client_id"), CLIENT_ID);
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");

    const forged = await fetch(`${redirectUri}?code=evil&state=wrong`);
    assert.equal(forged.status, 400, "rejects a callback with another state");

    const callback = await fetch(`${redirectUri}?code=the-code&state=${state}`);
    assert.equal(callback.status, 200);
    const token = await pending.done;

    const [exchange] = harness.fake.tokenRequests();
    assert.equal(exchange?.form?.["grant_type"], "authorization_code");
    assert.equal(exchange.form["code"], "the-code");
    const challenge = createHash("sha256")
      .update(exchange.form["code_verifier"] ?? "")
      .digest("base64url");
    assert.equal(challenge, authorize.searchParams.get("code_challenge"));
    assert.deepEqual(await harness.storage.token.read(), token);

    const reply = await harness.call("playlists_list");
    assert.equal(harness.fake.apiRequests().at(-1)?.authorization, `Bearer ${token.accessToken}`);
    assert.equal(reply.isError, true, "fake has no /me/playlists route, but the call was authenticated");
  });

  it("fails the login when the user denies access", async () => {
    const pending = await harness.context.login.start();
    const authorize = new URL(pending.url);
    const redirectUri = authorize.searchParams.get("redirect_uri") ?? "";
    const state = authorize.searchParams.get("state") ?? "";

    await fetch(`${redirectUri}?error=access_denied&state=${state}`);

    await assert.rejects(pending.done, /access_denied/);
    assert.equal(await harness.storage.token.read(), undefined);
  });
});

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  server.close();
  if (address === null || typeof address === "string") throw new Error("no TCP port");
  return address.port;
}
