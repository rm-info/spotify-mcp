import assert from "node:assert/strict";
import { describe, it } from "node:test";

import axios, { type InternalAxiosRequestConfig } from "axios";

import { LibraryService } from "../src/spotify/services/library.service.ts";
import { PlaylistService } from "../src/spotify/services/playlist.service.ts";

interface Call {
  method: string | undefined;
  url: string | undefined;
  params: unknown;
  body: unknown;
}

/** An axios instance whose adapter records requests and answers every call with a snapshot. */
function recordingClient(): { calls: Call[]; service: PlaylistService } {
  const calls: Call[] = [];
  const http = axios.create({
    adapter: (config: InternalAxiosRequestConfig) => {
      const body: unknown = typeof config.data === "string" ? JSON.parse(config.data) : undefined;
      calls.push({ method: config.method, url: config.url, params: config.params, body });
      return Promise.resolve({
        data: { snapshot_id: `snap-${calls.length}` },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      });
    },
  });
  return { calls, service: new PlaylistService(http, new LibraryService(http)) };
}

const uris = (count: number): string[] => Array.from({ length: count }, (_, i) => `spotify:track:t${i}`);

describe("PlaylistService", () => {
  it("adds in batches of 100, advancing the insert position", async () => {
    const { calls, service } = recordingClient();
    const snapshot = await service.addItems("p1", uris(150), 5);

    assert.deepEqual(
      calls.map(({ method, url, body }) => ({ method, url, body })),
      [
        { method: "post", url: "/playlists/p1/items", body: { uris: uris(150).slice(0, 100), position: 5 } },
        { method: "post", url: "/playlists/p1/items", body: { uris: uris(150).slice(100), position: 105 } },
      ],
    );
    assert.equal(snapshot, "snap-2");
  });

  it("replaces with the first 100 and appends the rest", async () => {
    const { calls, service } = recordingClient();
    await service.replaceItems("p1", uris(101));

    assert.deepEqual(
      calls.map(({ method, body }) => ({ method, body })),
      [
        { method: "put", body: { uris: uris(101).slice(0, 100) } },
        { method: "post", body: { uris: [uris(101)[100]] } },
      ],
    );
  });

  it("clears a playlist with an empty replace", async () => {
    const { calls, service } = recordingClient();
    await service.replaceItems("p1", []);
    assert.deepEqual(
      calls.map(({ method, body }) => ({ method, body })),
      [{ method: "put", body: { uris: [] } }],
    );
  });

  it("removes by URI and chains snapshot IDs across batches", async () => {
    const { calls, service } = recordingClient();
    await service.removeItems("p1", uris(101), "start");

    assert.deepEqual(
      calls.map(({ method, body }) => ({ method, body })),
      [
        {
          method: "delete",
          body: {
            items: uris(101)
              .slice(0, 100)
              .map((uri) => ({ uri })),
            snapshot_id: "start",
          },
        },
        { method: "delete", body: { items: [{ uri: uris(101)[100] }], snapshot_id: "snap-1" } },
      ],
    );
  });

  it("deletes a playlist through the unified library endpoint", async () => {
    const { calls, service } = recordingClient();
    await service.delete("p1");
    assert.deepEqual(
      calls.map(({ method, url, params }) => ({ method, url, params })),
      [{ method: "delete", url: "/me/library", params: { uris: "spotify:playlist:p1" } }],
    );
  });
});
