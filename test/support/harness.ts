import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { type AppContext, createAppContext } from "../../src/app-context.ts";
import { Storage, type StoredToken } from "../../src/config/storage.ts";
import { createMcpServer } from "../../src/server.ts";
import { FakeSpotify } from "./fake-spotify.ts";

export const CLIENT_ID = "test-client";

export interface ToolReply {
  text: string;
  isError: boolean;
}

export interface Harness {
  fake: FakeSpotify;
  storage: Storage;
  context: AppContext;
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolReply>;
  close: () => Promise<void>;
}

/**
 * The real server, services, axios client, and token handling, wired to a FakeSpotify
 * over HTTP and driven through an MCP client. Starts logged in unless `token` is null.
 */
export async function startHarness(token: Partial<StoredToken> | null = {}): Promise<Harness> {
  const fake = new FakeSpotify();
  const endpoints = await fake.start();
  const dir = await mkdtemp(join(tmpdir(), "spotify-mcp-it-"));
  const storage = new Storage(dir);
  await storage.config.write({ clientId: CLIENT_ID });
  if (token) {
    await storage.token.write({
      clientId: CLIENT_ID,
      accessToken: "access-initial",
      refreshToken: "refresh-initial",
      expiresAt: Date.now() + 3_600_000,
      scope: "all",
      ...token,
    });
  }

  const context = createAppContext({ storage, endpoints });
  const server = createMcpServer(context);
  const client = new Client({ name: "integration", version: "0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    fake,
    storage,
    context,
    call: async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const content = Array.isArray(result.content) ? result.content : [];
      const text = content
        .map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : ""))
        .join("");
      return { text, isError: result.isError === true };
    },
    close: async () => {
      await client.close();
      await fake.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export function track(id: string, name: string): Record<string, unknown> {
  return {
    type: "track",
    id,
    uri: `spotify:track:${id}`,
    name,
    duration_ms: 200_000,
    artists: [{ name: "Bill Evans" }],
    album: { type: "album", id: "al1", uri: "spotify:album:al1", name: "Everybody Digs", artists: [] },
  };
}

export function page(items: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { items, total: items.length, limit: 20, offset: 0, next: null, ...extra };
}
