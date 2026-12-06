import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

import type { AppContext } from "../app-context.ts";

export interface ToolDefinition<Input extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: Input;
  annotations: ToolAnnotations;
  /** Returns the text shown to the model; a thrown error becomes an `isError` result. */
  handler: (args: z.output<Input>, context: AppContext) => Promise<string>;
}

/** Shared annotation presets: every tool talks to Spotify, so all are open-world. */
export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: true };
export const MUTATING: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
export const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
};

export function registerTool<Input extends z.ZodObject>(
  server: McpServer,
  context: AppContext,
  tool: ToolDefinition<Input>,
): void {
  // The SDK types arguments of a generic schema as a plain record; parsing them again
  // (a cheap no-op on already-validated input) recovers the schema's output type.
  const inputSchema: z.ZodObject = tool.input;
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema,
      annotations: { title: tool.title, ...tool.annotations },
    },
    async (args) => runHandler(() => tool.handler(tool.input.parse(args), context)),
  );
}

async function runHandler(run: () => Promise<string>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: await run() }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text", text: message }], isError: true };
  }
}
