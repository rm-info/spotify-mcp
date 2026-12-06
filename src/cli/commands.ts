import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import type { AppContext } from "../app-context.ts";
import { openBrowser } from "../auth/browser.ts";
import { resolveSettings, storeClientId } from "../config/settings.ts";
import { createHttpServer } from "../http/http-server.ts";
import { hashPassword } from "../http/password.ts";
import { createMcpServer } from "../server.ts";

export interface CommandOptions {
  clientId?: string | undefined;
}

export type Command = (context: AppContext, options: CommandOptions) => Promise<void>;

/** stdout carries the MCP protocol, so every human-facing message goes to stderr. */
function log(message: string): void {
  process.stderr.write(`${message}\n`);
}

export const COMMANDS: Record<string, Command> = {
  serve: async (context) => {
    await createMcpServer(context).connect(new StdioServerTransport());
  },

  "serve-http": async (context) => {
    const publicUrl = process.env["SPOTIFY_MCP_PUBLIC_URL"];
    if (!publicUrl?.startsWith("https://")) {
      throw new Error(
        "Set SPOTIFY_MCP_PUBLIC_URL to the public HTTPS origin, e.g. https://raspberrypi.your-tailnet.ts.net",
      );
    }
    if (!(await context.storage.password.read())) {
      throw new Error("No password set. Run `spotify-mcp set-password` first.");
    }
    if (!(await context.storage.token.read())) {
      log("Warning: not logged in to Spotify yet. Run `spotify-mcp auth` (see the README).");
    }
    const host = process.env["SPOTIFY_MCP_HOST"] ?? "127.0.0.1";
    const port = Number(process.env["SPOTIFY_MCP_PORT"] ?? "8787");
    const server = createHttpServer(context, { publicUrl: new URL(publicUrl), log });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, resolve);
    });
    log(`Listening on http://${host}:${port}, connector URL: ${new URL("/mcp", publicUrl).toString()}`);
  },

  "set-password": async (context) => {
    if (process.stdin.isTTY) {
      throw new Error(
        'Pipe the password on stdin, e.g.: read -rs P && printf %s "$P" | spotify-mcp set-password',
      );
    }
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    const password = Buffer.concat(chunks)
      .toString("utf8")
      .replace(/\r?\n$/, "");
    await context.storage.password.write(await hashPassword(password));
    // Tokens issued under the old password must not outlive it.
    await context.storage.oauth.delete();
    log("Password stored. Existing connector sessions were revoked; reconnect from Claude.");
  },

  auth: async (context, { clientId }) => {
    if (clientId !== undefined) await storeClientId(context.storage, clientId);
    const { redirectUri } = await resolveSettings(context.storage);
    const pending = await context.login.start();
    log(`Register this Redirect URI in your Spotify app: ${redirectUri}`);
    log(`Opening the browser. If it does not open, visit:\n${pending.url}`);
    openBrowser(pending.url);
    await pending.done;
    const profile = await context.spotify.user.getProfile();
    log(`Logged in as ${profile.display_name ?? profile.id}. Token stored in ${context.storage.dir}`);
  },

  status: async (context) => {
    const [settings, token] = await Promise.all([
      resolveSettings(context.storage),
      context.storage.token.read(),
    ]);
    log(`Data directory: ${context.storage.dir}`);
    log(`Client ID:      ${settings.clientId ?? "(not set)"}`);
    log(`Redirect URI:   ${settings.redirectUri}`);
    log(`Logged in:      ${token ? "yes" : "no"}`);
    log(`HTTP password:  ${(await context.storage.password.read()) ? "set" : "(not set)"}`);
  },

  logout: async (context) => {
    await context.storage.token.delete();
    log("Removed the stored Spotify token.");
  },

  reset: async (context) => {
    await context.storage.clear();
    log(`Deleted ${context.storage.dir}.`);
  },
};
