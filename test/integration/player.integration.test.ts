import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { type Harness, page, startHarness, track } from "../support/harness.ts";

const DEVICES = {
  devices: [
    { id: "dev-phone", name: "Phone", type: "Smartphone", is_active: false, volume_percent: 50 },
    { id: "dev-desk", name: "Desk Speaker", type: "Speaker", is_active: true, volume_percent: 30 },
  ],
};

describe("player tools (integration)", () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await startHarness();
    harness.fake
      .on("GET", "/me/player/devices", () => ({ body: DEVICES }))
      .on("PUT", "/me/player/play", () => ({ status: 204 }));
  });

  afterEach(async () => {
    await harness.close();
  });

  it("plays the best search match for a query and reports what it picked", async () => {
    harness.fake.on("GET", "/search", () => ({ body: { tracks: page([track("t1", "Peace Piece")]) } }));

    const reply = await harness.call("play", { query: "peace piece bill evans" });

    assert.equal(reply.isError, false);
    assert.match(reply.text, /"Peace Piece" — Bill Evans/);
    const [search, play] = harness.fake.apiRequests();
    assert.equal(search?.query.get("q"), "peace piece bill evans");
    assert.equal(search.query.get("type"), "track");
    assert.equal(search.query.get("limit"), "1");
    assert.equal(play?.method, "PUT");
    assert.deepEqual(play.body, { uris: ["spotify:track:t1"] });
  });

  it("plays an album link on a device chosen by name, starting at a position", async () => {
    const reply = await harness.call("play", {
      uri: "https://open.spotify.com/intl-de/album/al1?si=x",
      start_at: 3,
      device: "desk speaker",
    });

    assert.equal(reply.isError, false);
    const play = harness.fake.apiRequests().find((request) => request.path === "/me/player/play");
    assert.equal(play?.query.get("device_id"), "dev-desk");
    assert.deepEqual(play.body, { context_uri: "spotify:album:al1", offset: { position: 3 } });
  });

  it("explains how to recover when no device is active", async () => {
    harness.fake.once("PUT", "/me/player/play", {
      status: 404,
      body: {
        error: {
          status: 404,
          message: "Player command failed: No active device found",
          reason: "NO_ACTIVE_DEVICE",
        },
      },
    });

    const reply = await harness.call("playback_control", { action: "resume" });

    assert.equal(reply.isError, true);
    assert.match(reply.text, /No active Spotify device/);
    assert.match(reply.text, /devices/);
  });

  it("rejects an unknown device name with the available names", async () => {
    const reply = await harness.call("devices", { transfer_to: "Kitchen" });
    assert.equal(reply.isError, true);
    assert.match(reply.text, /Phone, Desk Speaker/);
  });

  it("waits out a short 429 and retries once", async () => {
    harness.fake
      .once("PUT", "/me/player/volume", {
        status: 429,
        headers: { "Retry-After": "0" },
        body: { error: { status: 429, message: "slow down" } },
      })
      .on("PUT", "/me/player/volume", () => ({ status: 204 }));

    const reply = await harness.call("playback_control", { action: "volume", volume_percent: 40 });

    assert.equal(reply.isError, false);
    const volumeCalls = harness.fake.apiRequests().filter((request) => request.path === "/me/player/volume");
    assert.equal(volumeCalls.length, 2);
    assert.equal(volumeCalls[1]?.query.get("volume_percent"), "40");
  });

  it("reports idle playback (204) instead of failing", async () => {
    harness.fake.on("GET", "/me/player", () => ({ status: 204 }));
    const reply = await harness.call("now_playing");
    assert.deepEqual(reply, { text: "Nothing is playing and no device is active.", isError: false });
  });

  it("requires the value for actions that take one, without calling Spotify", async () => {
    const reply = await harness.call("playback_control", { action: "seek" });
    assert.equal(reply.isError, true);
    assert.match(reply.text, /position_ms/);
    assert.equal(harness.fake.apiRequests().length, 0);
  });
});
