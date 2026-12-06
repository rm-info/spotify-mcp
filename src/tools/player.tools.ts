import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { AppContext } from "../app-context.ts";
import { formatDuration, formatItem, formatList } from "../format/formatters.ts";
import type { PlayTarget } from "../spotify/services/player.service.ts";
import type { PlaybackState } from "../spotify/types.ts";
import type { ItemType } from "../spotify/uri.ts";
import { MUTATING, READ_ONLY, registerTool } from "./define-tool.ts";
import { deviceParam, urisParam } from "./params.ts";
import { parseUris, resolveDeviceId, resolveTarget } from "./resolvers.ts";

const PLAYABLE: readonly ItemType[] = ["track", "episode"];
const CONTEXTS: readonly ItemType[] = ["album", "playlist", "artist", "show", "audiobook"];

const CONTROL_ACTIONS = [
  "pause",
  "resume",
  "next",
  "previous",
  "seek",
  "volume",
  "shuffle",
  "repeat",
] as const;

export function registerPlayerTools(server: McpServer, context: AppContext): void {
  registerTool(server, context, {
    name: "play",
    title: "Play",
    description:
      "Start playback of a URI, a search match, or a list of tracks. With no arguments, resumes. Requires Premium and an open Spotify device.",
    input: z.object({
      uri: z
        .string()
        .optional()
        .describe("Track, episode, album, playlist, artist, show, or audiobook URI/URL."),
      query: z.string().optional().describe("Search text; plays the best match of `query_type`."),
      query_type: z.enum(["track", "album", "artist", "playlist", "show", "episode"]).default("track"),
      uris: urisParam.optional().describe("Several tracks/episodes to play in order (instead of uri/query)."),
      start_at: z
        .union([z.number().int().min(0), z.string()])
        .optional()
        .describe("Inside an album/playlist: zero-based position or a track URI to start from."),
      device: deviceParam,
    }),
    annotations: MUTATING,
    handler: async (args, ctx) => {
      const deviceId = await resolveDeviceId(ctx, args.device);
      if (args.uris !== undefined) {
        const uris = parseUris(args.uris, PLAYABLE);
        await ctx.spotify.player.play({ uris }, deviceId);
        return `Playing ${uris.length} items.`;
      }
      if (args.uri === undefined && args.query === undefined) {
        await ctx.spotify.player.play({}, deviceId);
        return "Resumed playback.";
      }
      const { ref, label } = await resolveTarget(ctx, args, args.query_type, [...PLAYABLE, ...CONTEXTS]);
      const target: PlayTarget = PLAYABLE.includes(ref.type)
        ? { uris: [ref.uri] }
        : { contextUri: ref.uri, offset: toOffset(args.start_at) };
      await ctx.spotify.player.play(target, deviceId);
      return `Playing ${label}`;
    },
  });

  registerTool(server, context, {
    name: "playback_control",
    title: "Control playback",
    description: "Pause, resume, skip, go back, seek, set volume, toggle shuffle, or set repeat.",
    input: z.object({
      action: z.enum(CONTROL_ACTIONS),
      position_ms: z.number().int().min(0).optional().describe("For seek."),
      volume_percent: z.number().int().min(0).max(100).optional().describe("For volume."),
      shuffle: z.boolean().optional().describe("For shuffle."),
      repeat: z.enum(["off", "track", "context"]).optional().describe("For repeat."),
      device: deviceParam,
    }),
    annotations: MUTATING,
    handler: async (args, ctx) => {
      const deviceId = await resolveDeviceId(ctx, args.device);
      const { player } = ctx.spotify;
      switch (args.action) {
        case "pause": {
          await player.pause(deviceId);
          return "Paused.";
        }
        case "resume": {
          await player.play({}, deviceId);
          return "Resumed.";
        }
        case "next": {
          await player.next(deviceId);
          return "Skipped to next.";
        }
        case "previous": {
          await player.previous(deviceId);
          return "Went back to previous.";
        }
        case "seek": {
          const position = required(args.position_ms, "position_ms");
          await player.seek(position, deviceId);
          return `Seeked to ${formatDuration(position)}.`;
        }
        case "volume": {
          const volume = required(args.volume_percent, "volume_percent");
          await player.setVolume(volume, deviceId);
          return `Volume set to ${volume}%.`;
        }
        case "shuffle": {
          const shuffle = required(args.shuffle, "shuffle");
          await player.setShuffle(shuffle, deviceId);
          return `Shuffle ${shuffle ? "on" : "off"}.`;
        }
        case "repeat": {
          const repeat = required(args.repeat, "repeat");
          await player.setRepeat(repeat, deviceId);
          return `Repeat: ${repeat}.`;
        }
      }
    },
  });

  registerTool(server, context, {
    name: "now_playing",
    title: "Now playing",
    description: "Current item, progress, device, shuffle and repeat state.",
    input: z.object({}),
    annotations: READ_ONLY,
    handler: async (_args, { spotify }) => {
      const state = await spotify.player.getState();
      return state ? formatPlayback(state) : "Nothing is playing and no device is active.";
    },
  });

  registerTool(server, context, {
    name: "devices",
    title: "Devices",
    description: "List Spotify Connect devices, or transfer playback to one.",
    input: z.object({
      transfer_to: z.string().optional().describe("Device name or ID to move playback to."),
      play: z.boolean().default(true).describe("Start playing on the new device after transfer."),
    }),
    annotations: MUTATING,
    handler: async ({ transfer_to: transferTo, play }, ctx) => {
      const deviceId = await resolveDeviceId(ctx, transferTo);
      if (deviceId !== undefined) {
        await ctx.spotify.player.transfer(deviceId, play);
        return `Transferred playback to ${transferTo ?? deviceId}.`;
      }
      const devices = await ctx.spotify.player.getDevices();
      return formatList(devices, (device) => {
        const volume = device.volume_percent === null ? "" : `, volume ${device.volume_percent}%`;
        return `${device.name} (${device.type}${device.is_active ? ", active" : ""}${volume}) id=${device.id ?? "n/a"}`;
      });
    },
  });

  registerTool(server, context, {
    name: "queue_get",
    title: "Show queue",
    description: "The current item and what plays next.",
    input: z.object({}),
    annotations: READ_ONLY,
    handler: async (_args, { spotify }) => {
      const { currently_playing: current, queue } = await spotify.player.getQueue();
      return `Now: ${current ? formatItem(current) : "(nothing)"}\n\nUp next:\n${formatList(queue, formatItem)}`;
    },
  });

  registerTool(server, context, {
    name: "queue_add",
    title: "Add to queue",
    description: "Queue a track or episode by URI, or the best track match for a query.",
    input: z.object({
      uri: z.string().optional().describe("Track or episode URI/URL."),
      query: z.string().optional().describe("Search text; queues the best track match."),
      device: deviceParam,
    }),
    annotations: MUTATING,
    handler: async (args, ctx) => {
      const deviceId = await resolveDeviceId(ctx, args.device);
      const { ref, label } = await resolveTarget(ctx, args, "track", PLAYABLE);
      await ctx.spotify.player.addToQueue(ref.uri, deviceId);
      return `Queued ${label}`;
    },
  });
}

function toOffset(startAt: number | string | undefined): PlayTarget["offset"] {
  if (startAt === undefined) return undefined;
  return typeof startAt === "number"
    ? { position: startAt }
    : { uri: parseUris([startAt], PLAYABLE)[0] ?? "" };
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`\`${name}\` is required for this action.`);
  return value;
}

function formatPlayback(state: PlaybackState): string {
  const progress = state.progress_ms === null ? "" : ` at ${formatDuration(state.progress_ms)}`;
  return [
    `${state.is_playing ? "Playing" : "Paused"}${progress}: ${state.item ? formatItem(state.item) : "(unknown item)"}`,
    `Device: ${state.device.name} (volume ${state.device.volume_percent ?? "n/a"}%)`,
    `Shuffle: ${state.shuffle_state ? "on" : "off"} · Repeat: ${state.repeat_state}`,
    ...(state.context ? [`Context: ${state.context.uri}`] : []),
  ].join("\n");
}
