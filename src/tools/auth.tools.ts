import { setTimeout as sleep } from "node:timers/promises";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { openBrowser } from "../auth/browser.ts";
import { storeClientId } from "../config/settings.ts";
import { MUTATING, registerTool } from "./define-tool.ts";

/** How long the tool call waits for the browser approval before returning the URL. */
const APPROVAL_WAIT_MS = 120_000;

export function registerAuthTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "authenticate",
    title: "Connect Spotify",
    description:
      "Log in to Spotify: opens the browser for approval and waits for it. Call when another tool reports that login is needed.",
    input: z.object({
      client_id: z
        .string()
        .optional()
        .describe("Client ID of the user's Spotify developer app; stored for later logins."),
    }),
    annotations: MUTATING,
    handler: async ({ client_id: clientId }, { storage, login, spotify }) => {
      if (clientId !== undefined) await storeClientId(storage, clientId);
      const pending = await login.start();
      openBrowser(pending.url);

      const waiting = sleep(APPROVAL_WAIT_MS, "waiting" as const, { ref: false });
      const outcome = await Promise.race([pending.done, waiting]);
      if (outcome === "waiting") {
        return `Still waiting for approval. Ask the user to open this URL, then retry the request:\n${pending.url}`;
      }
      // The login itself succeeded; a failed profile lookup must not report it as failed.
      const profile = await spotify.user.getProfile().catch(() => undefined);
      return profile
        ? `Connected to Spotify as ${profile.display_name ?? profile.id}.`
        : "Connected to Spotify.";
    },
  });
}
