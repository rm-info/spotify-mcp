#!/usr/bin/env node
import { parseArgs } from "node:util";

import { createAppContext } from "./app-context.ts";
import { COMMANDS } from "./cli/commands.ts";

const USAGE = `Usage: spotify-mcp [command] [--client-id <id>]

Commands:
  serve         Run the MCP server on stdio (default)
  serve-http    Run the MCP server over HTTP with OAuth (needs SPOTIFY_MCP_PUBLIC_URL)
  set-password  Set the password of the HTTP server's consent page (read from stdin)
  auth          Log in to Spotify in the browser
  status        Show the configuration and login state
  logout        Delete the stored token
  reset         Delete all stored data (config and token)`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { "client-id": { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  const name = positionals[0] ?? "serve";
  const command = COMMANDS[name];
  if (values.help === true || command === undefined) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = values.help === true ? 0 : 1;
    return;
  }
  await command(createAppContext(), { clientId: values["client-id"] });
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
