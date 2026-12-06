import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { formatPage, formatPlaylist, formatPlaylistEntry } from "../format/formatters.ts";
import type { ItemType } from "../spotify/uri.ts";
import { parseRefOf } from "../spotify/uri.ts";
import { DESTRUCTIVE, MUTATING, READ_ONLY, registerTool } from "./define-tool.ts";
import { limitParam, offsetParam, playlistParam, snapshotParam, urisParam } from "./params.ts";
import { parseUris } from "./resolvers.ts";

const PLAYLIST_ITEM_TYPES: readonly ItemType[] = ["track", "episode"];

const detailsInput = {
  description: z.string().optional(),
  public: z.boolean().optional().describe("Visible on the user's profile."),
  collaborative: z.boolean().optional().describe("Others can edit; requires public=false."),
};

export function registerPlaylistTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "playlists_list",
    title: "List playlists",
    description: "The user's own and followed playlists.",
    input: z.object({ limit: limitParam(50, 20), offset: offsetParam }),
    annotations: READ_ONLY,
    handler: async (page, { spotify }) => {
      const [playlists, me] = await Promise.all([
        spotify.playlists.listMine(page),
        spotify.user.getProfile(),
      ]);
      return formatPage(playlists, (playlist) => formatPlaylist(playlist, me.id));
    },
  });

  registerTool(server, context, {
    name: "playlist_items",
    title: "Playlist items",
    description:
      "Tracks of a playlist. Spotify only allows this for playlists the user owns or collaborates on.",
    input: z.object({ playlist: playlistParam, limit: limitParam(50, 50), offset: offsetParam }),
    annotations: READ_ONLY,
    handler: async ({ playlist, limit, offset }, { spotify }) => {
      const items = await spotify.playlists.getItems(playlistId(playlist), { limit, offset });
      return formatPage(items, formatPlaylistEntry);
    },
  });

  registerTool(server, context, {
    name: "playlist_create",
    title: "Create playlist",
    description: "Create a playlist (private by default), optionally filled with tracks.",
    input: z.object({
      name: z.string().min(1),
      ...detailsInput,
      public: detailsInput.public.default(false),
      uris: urisParam.optional().describe("Tracks/episodes to add right away."),
    }),
    annotations: MUTATING,
    handler: async ({ uris, ...details }, { spotify }) => {
      const playlist = await spotify.playlists.create(details);
      if (uris !== undefined) {
        await spotify.playlists.addItems(playlist.id, parseUris(uris, PLAYLIST_ITEM_TYPES));
      }
      // The create response predates the additions, so report the count and URI directly.
      const visibility = playlist.public === true ? "public" : "private";
      return `Created "${playlist.name}" (${visibility}) with ${uris?.length ?? 0} items: ${playlist.uri}`;
    },
  });

  registerTool(server, context, {
    name: "playlist_update",
    title: "Update playlist details",
    description: "Rename a playlist or change its description, visibility, or collaborative flag.",
    input: z.object({ playlist: playlistParam, name: z.string().min(1).optional(), ...detailsInput }),
    annotations: MUTATING,
    handler: async ({ playlist, ...details }, { spotify }) => {
      await spotify.playlists.updateDetails(playlistId(playlist), details);
      return "Playlist updated.";
    },
  });

  registerTool(server, context, {
    name: "playlist_add",
    title: "Add to playlist",
    description: "Add tracks/episodes to a playlist, appended or at a position.",
    input: z.object({
      playlist: playlistParam,
      uris: urisParam,
      position: z.number().int().min(0).optional().describe("Zero-based insert position; omit to append."),
    }),
    annotations: MUTATING,
    handler: async ({ playlist, uris, position }, { spotify }) => {
      const parsed = parseUris(uris, PLAYLIST_ITEM_TYPES);
      const snapshot = await spotify.playlists.addItems(playlistId(playlist), parsed, position);
      return `Added ${parsed.length} items. snapshot_id=${snapshot ?? "n/a"}`;
    },
  });

  registerTool(server, context, {
    name: "playlist_remove",
    title: "Remove from playlist",
    description: "Remove tracks/episodes from a playlist (every occurrence of each).",
    input: z.object({ playlist: playlistParam, uris: urisParam, snapshot_id: snapshotParam }),
    annotations: DESTRUCTIVE,
    handler: async ({ playlist, uris, snapshot_id: snapshotId }, { spotify }) => {
      const parsed = parseUris(uris, PLAYLIST_ITEM_TYPES);
      const snapshot = await spotify.playlists.removeItems(playlistId(playlist), parsed, snapshotId);
      return `Removed ${parsed.length} items. snapshot_id=${snapshot ?? "n/a"}`;
    },
  });

  registerTool(server, context, {
    name: "playlist_reorder",
    title: "Reorder playlist",
    description:
      "Move a block of items: `range_length` items starting at `range_start` go before `insert_before`.",
    input: z.object({
      playlist: playlistParam,
      range_start: z.number().int().min(0),
      insert_before: z.number().int().min(0),
      range_length: z.number().int().min(1).default(1),
      snapshot_id: snapshotParam,
    }),
    annotations: MUTATING,
    handler: async (args, { spotify }) => {
      const snapshot = await spotify.playlists.reorder(playlistId(args.playlist), {
        rangeStart: args.range_start,
        insertBefore: args.insert_before,
        rangeLength: args.range_length,
        snapshotId: args.snapshot_id,
      });
      return `Reordered. snapshot_id=${snapshot}`;
    },
  });

  registerTool(server, context, {
    name: "playlist_replace",
    title: "Replace playlist items",
    description: "Replace all items of a playlist with `uris`; an empty list clears it.",
    input: z.object({
      playlist: playlistParam,
      uris: z.array(z.string()).describe("New contents, in order."),
    }),
    annotations: DESTRUCTIVE,
    handler: async ({ playlist, uris }, { spotify }) => {
      const parsed = parseUris(uris, PLAYLIST_ITEM_TYPES);
      await spotify.playlists.replaceItems(playlistId(playlist), parsed);
      return parsed.length > 0 ? `Playlist now has ${parsed.length} items.` : "Playlist cleared.";
    },
  });

  registerTool(server, context, {
    name: "playlist_delete",
    title: "Delete playlist",
    description: "Remove a playlist from the user's library (Spotify's delete is an unfollow).",
    input: z.object({ playlist: playlistParam }),
    annotations: DESTRUCTIVE,
    handler: async ({ playlist }, { spotify }) => {
      await spotify.playlists.delete(playlistId(playlist));
      return "Playlist deleted.";
    },
  });
}

function playlistId(input: string): string {
  return parseRefOf(input, ["playlist"]).id;
}
