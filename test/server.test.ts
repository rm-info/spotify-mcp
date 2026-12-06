import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createAppContext } from "../src/app-context.ts";
import { Storage } from "../src/config/storage.ts";
import { createMcpServer } from "../src/server.ts";

describe("MCP server", () => {
  let dir: string;
  let client: Client;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "spotify-mcp-"));
    const server = createMcpServer(createAppContext({ storage: new Storage(dir) }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("exposes playback, search, library, and playlist tools", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    for (const name of [
      "authenticate",
      "search",
      "play",
      "playback_control",
      "queue_add",
      "library_save",
      "library_remove",
      "playlist_create",
      "playlist_add",
      "playlist_remove",
      "playlist_delete",
    ]) {
      assert.ok(names.includes(name), `missing tool ${name}`);
    }
  });

  it("answers with a login instruction, not a crash, when no token is stored", async () => {
    const result = await client.callTool({ name: "now_playing", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /authenticate/);
  });

  it("rejects a playlist URI where a track is required before calling Spotify", async () => {
    const result = await client.callTool({
      name: "playlist_add",
      arguments: { playlist: "spotify:playlist:abc", uris: ["spotify:playlist:def"] },
    });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /Expected a track or episode/);
  });
});
