import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { formatItem, formatList, formatPage } from "../format/formatters.ts";
import { TIME_RANGES } from "../spotify/services/user.service.ts";
import { READ_ONLY, registerTool } from "./define-tool.ts";
import { limitParam, offsetParam } from "./params.ts";

export function registerStatsTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "recently_played",
    title: "Recently played",
    description: "Tracks the user played most recently, newest first.",
    input: z.object({ limit: limitParam(50, 20) }),
    annotations: READ_ONLY,
    handler: async ({ limit }, { spotify }) => {
      const history = await spotify.player.getRecentlyPlayed(limit);
      return formatList(history, (entry) => `${entry.played_at} ${formatItem(entry.track)}`);
    },
  });

  registerTool(server, context, {
    name: "top_items",
    title: "Top tracks or artists",
    description: "The user's most played tracks or artists over a time range (~4 weeks, ~6 months, ~1 year).",
    input: z.object({
      type: z.enum(["tracks", "artists"]),
      time_range: z.enum(TIME_RANGES).default("medium_term"),
      limit: limitParam(50, 20),
      offset: offsetParam,
    }),
    annotations: READ_ONLY,
    handler: async ({ type, time_range: timeRange, limit, offset }, { spotify }) => {
      const page = { limit, offset };
      return type === "tracks"
        ? formatPage(await spotify.user.getTopTracks(timeRange, page), formatItem)
        : formatPage(await spotify.user.getTopArtists(timeRange, page), formatItem);
    },
  });
}
