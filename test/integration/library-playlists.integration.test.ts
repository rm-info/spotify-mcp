import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { type Harness, page, startHarness, track } from "../support/harness.ts";

const trackUris = (count: number): string[] => Array.from({ length: count }, (_, i) => `spotify:track:t${i}`);

describe("library tools (integration)", () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await startHarness();
    harness.fake
      .on("PUT", "/me/library", () => ({ status: 200 }))
      .on("DELETE", "/me/library", () => ({ status: 200 }));
  });

  afterEach(async () => {
    await harness.close();
  });

  it("saves through /me/library in batches of 40", async () => {
    const reply = await harness.call("library_save", { uris: trackUris(41) });

    assert.equal(reply.isError, false);
    const batches = harness.fake.apiRequests().map((request) => request.query.get("uris")?.split(","));
    assert.deepEqual(batches, [trackUris(41).slice(0, 40), trackUris(41).slice(40)]);
  });

  it("removes liked songs and unfollows artists given as links", async () => {
    const reply = await harness.call("library_remove", {
      uris: ["https://open.spotify.com/track/t1", "spotify:artist:a1"],
    });

    assert.equal(reply.isError, false);
    const [request] = harness.fake.apiRequests();
    assert.equal(request?.method, "DELETE");
    assert.equal(request.query.get("uris"), "spotify:track:t1,spotify:artist:a1");
  });

  it("lists liked songs with paging hints", async () => {
    harness.fake.on("GET", "/me/tracks", (request) => ({
      body: page([{ added_at: "2026-01-01", track: track("t1", "Peace Piece") }], {
        offset: Number(request.query.get("offset")),
        total: 30,
        next: "more",
      }),
    }));

    const reply = await harness.call("library_list", { kind: "tracks", limit: 1, offset: 4 });

    assert.match(reply.text, /^5\. "Peace Piece"/);
    assert.match(reply.text, /Showing 5–5 of 30\. More: offset=5\./);
  });
});

describe("playlist tools (integration)", () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await startHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it("creates a private playlist on /me/playlists and fills it via /items", async () => {
    harness.fake
      .on("POST", "/me/playlists", (request) => ({
        status: 201,
        body: { type: "playlist", id: "p1", uri: "spotify:playlist:p1", ...(request.body as object) },
      }))
      .on("POST", "/playlists/p1/items", () => ({ status: 201, body: { snapshot_id: "s1" } }));

    const reply = await harness.call("playlist_create", {
      name: "Long Run",
      description: "170 bpm",
      uris: ["spotify:track:t1", "https://open.spotify.com/track/t2"],
    });

    assert.equal(reply.isError, false);
    const [create, add] = harness.fake.apiRequests();
    assert.deepEqual(create?.body, { name: "Long Run", description: "170 bpm", public: false });
    assert.deepEqual(add?.body, { uris: ["spotify:track:t1", "spotify:track:t2"] });
  });

  it("reads playlist entries from the post-February-2026 `item` field", async () => {
    harness.fake.on("GET", "/playlists/p1/items", () => ({
      body: page([{ added_at: "2026-01-01", item: track("t1", "Peace Piece") }, { item: null }]),
    }));

    const reply = await harness.call("playlist_items", { playlist: "spotify:playlist:p1" });

    assert.match(reply.text, /1\. "Peace Piece" — Bill Evans/);
    assert.match(reply.text, /2\. \(unavailable item\)/);
  });

  it("removes tracks by URI with the caller's snapshot", async () => {
    harness.fake.on("DELETE", "/playlists/p1/items", () => ({ body: { snapshot_id: "s2" } }));

    const reply = await harness.call("playlist_remove", {
      playlist: "https://open.spotify.com/playlist/p1",
      uris: ["spotify:track:t1"],
      snapshot_id: "s1",
    });

    assert.match(reply.text, /snapshot_id=s2/);
    assert.deepEqual(harness.fake.apiRequests()[0]?.body, {
      items: [{ uri: "spotify:track:t1" }],
      snapshot_id: "s1",
    });
  });

  it("deletes a playlist by removing it from the library", async () => {
    harness.fake.on("DELETE", "/me/library", () => ({ status: 200 }));

    const reply = await harness.call("playlist_delete", { playlist: "spotify:playlist:p1" });

    assert.equal(reply.isError, false);
    assert.equal(harness.fake.apiRequests()[0]?.query.get("uris"), "spotify:playlist:p1");
  });

  it("surfaces Spotify's error for playlists the user does not own", async () => {
    harness.fake.on("GET", "/playlists/p9/items", () => ({
      status: 403,
      body: { error: { status: 403, message: "Forbidden" } },
    }));

    const reply = await harness.call("playlist_items", { playlist: "spotify:playlist:p9" });

    assert.deepEqual(reply, { text: "Spotify API 403: Forbidden", isError: true });
  });
});
