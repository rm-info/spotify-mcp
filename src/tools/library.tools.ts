import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { formatItem, formatList, formatPage } from "../format/formatters.ts";
import { SAVED_KINDS } from "../spotify/services/library.service.ts";
import type { CatalogItem, SavedItem } from "../spotify/types.ts";
import type { ItemType } from "../spotify/uri.ts";
import { DESTRUCTIVE, MUTATING, READ_ONLY, registerTool } from "./define-tool.ts";
import { limitParam, offsetParam, urisParam } from "./params.ts";
import { parseUris } from "./resolvers.ts";

const LIBRARY_TYPES: readonly ItemType[] = [
  "track",
  "album",
  "artist",
  "playlist",
  "show",
  "episode",
  "audiobook",
  "user",
];

export function registerLibraryTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "library_list",
    title: "List library",
    description: "List Liked Songs, saved albums/shows/episodes/audiobooks, or followed artists.",
    input: z.object({
      kind: z.enum([...SAVED_KINDS, "artists"]),
      limit: limitParam(50, 20),
      offset: offsetParam.describe("Zero-based index of the first item (not used for artists)."),
      after: z.string().optional().describe("For artists: the cursor from the previous page."),
    }),
    annotations: READ_ONLY,
    handler: async ({ kind, limit, offset, after }, { spotify }) => {
      if (kind === "artists") {
        const page = await spotify.library.listFollowedArtists(limit, after);
        const last = page.items.at(-1);
        const more = page.next !== null && last ? `\n\nMore: after=${last.id}` : "";
        return `${formatList(page.items, formatItem)}${more}`;
      }
      const page = await spotify.library.listSaved(kind, { limit, offset });
      return formatPage(page, formatSaved);
    },
  });

  registerTool(server, context, {
    name: "library_save",
    title: "Save to library",
    description: "Like tracks, save albums/shows/episodes/audiobooks/playlists, or follow artists and users.",
    input: z.object({ uris: urisParam }),
    annotations: MUTATING,
    handler: async ({ uris }, { spotify }) => {
      const parsed = parseUris(uris, LIBRARY_TYPES);
      await spotify.library.save(parsed);
      return `Saved ${parsed.length} items to the library.`;
    },
  });

  registerTool(server, context, {
    name: "library_remove",
    title: "Remove from library",
    description:
      "Unlike tracks, remove saved albums/shows/episodes/audiobooks, unfollow artists/users, or remove playlists.",
    input: z.object({ uris: urisParam }),
    annotations: DESTRUCTIVE,
    handler: async ({ uris }, { spotify }) => {
      const parsed = parseUris(uris, LIBRARY_TYPES);
      await spotify.library.remove(parsed);
      return `Removed ${parsed.length} items from the library.`;
    },
  });

  registerTool(server, context, {
    name: "library_check",
    title: "Check library",
    description: "Whether each item is saved (or followed).",
    input: z.object({ uris: urisParam }),
    annotations: READ_ONLY,
    handler: async ({ uris }, { spotify }) => {
      const parsed = parseUris(uris, [...LIBRARY_TYPES, "artist"]);
      const saved = await spotify.library.contains(parsed);
      return parsed
        .map((uri, index) => `${uri}: ${saved[index] === true ? "saved" : "not saved"}`)
        .join("\n");
    },
  });
}

function formatSaved(saved: SavedItem): string {
  const item: CatalogItem | undefined =
    saved.track ?? saved.album ?? saved.show ?? saved.episode ?? saved.audiobook;
  return item ? formatItem(item) : "(unavailable item)";
}
