import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { formatItem, formatPage, formatPlaylistEntry } from "../format/formatters.ts";
import { SEARCH_TYPES } from "../spotify/services/catalog.service.ts";
import type { CatalogItem } from "../spotify/types.ts";
import { parseRef } from "../spotify/uri.ts";
import { READ_ONLY, registerTool } from "./define-tool.ts";
import { limitParam, offsetParam } from "./params.ts";

/** Spotify caps search pages at 10 results per type since February 2026. */
const SEARCH_MAX = 10;

export function registerCatalogTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "search",
    title: "Search Spotify",
    description: "Search the catalog. Returns one page per requested type, each line ending in a URI.",
    input: z.object({
      query: z.string().min(1).describe("Search text; supports filters like artist:, album:, year:, genre:."),
      types: z.array(z.enum(SEARCH_TYPES)).min(1).default(["track"]),
      limit: limitParam(SEARCH_MAX, 5),
      offset: offsetParam,
    }),
    annotations: READ_ONLY,
    handler: async ({ query, types, limit, offset }, { spotify }) => {
      const result = await spotify.catalog.search(query, types, { limit, offset });
      return types
        .map((type) => {
          const page = result[`${type}s`];
          const body = page ? formatPage(page, renderNullable) : "(none)";
          return `## ${type}s\n${body}`;
        })
        .join("\n\n");
    },
  });

  registerTool(server, context, {
    name: "get_details",
    title: "Get item details",
    description:
      "Details of a track, album (with its tracks), artist (with albums), playlist (with items if it is the user's), show, episode, or audiobook.",
    input: z.object({
      uri: z.string().describe("Spotify URI or open.spotify.com URL."),
      limit: limitParam(50, 20),
      offset: offsetParam,
    }),
    annotations: READ_ONLY,
    handler: async ({ uri, limit, offset }, { spotify }) => {
      const ref = parseRef(uri);
      const page = { limit, offset };
      if (ref.type === "playlist") {
        const [playlist, items] = await Promise.all([
          spotify.playlists.get(ref.id),
          spotify.playlists.getItems(ref.id, page).catch(() => undefined),
        ]);
        const contents = items
          ? formatPage(items, formatPlaylistEntry)
          : "(contents are only readable for your own playlists)";
        return `${formatItem(playlist)}\n${playlist.description ?? ""}\n\n${contents}`;
      }
      const [item, children] = await Promise.all([
        spotify.catalog.getItem(ref),
        spotify.catalog.getChildren(ref, page),
      ]);
      return children ? `${formatItem(item)}\n\n${formatPage(children, formatItem)}` : formatItem(item);
    },
  });
}

function renderNullable(item: CatalogItem | null): string {
  return item ? formatItem(item) : "(unavailable)";
}
