import { z } from "zod";

/** Input fields shared by several tools, so names, limits, and wording stay consistent. */

export function limitParam(max: number, fallback: number): z.ZodDefault<z.ZodNumber> {
  return z.number().int().min(1).max(max).default(fallback).describe(`Items per page (1-${max}).`);
}

export const offsetParam = z.number().int().min(0).default(0).describe("Zero-based index of the first item.");

export const deviceParam = z
  .string()
  .optional()
  .describe("Device name or ID (see `devices`); defaults to the active device.");

export const playlistParam = z.string().describe("Playlist URI, open.spotify.com URL, or ID.");

export const urisParam = z
  .array(z.string())
  .min(1)
  .describe("Spotify URIs or open.spotify.com URLs (IDs work where the type is implied).");

export const snapshotParam = z
  .string()
  .optional()
  .describe("Playlist snapshot ID to apply the change against (from a previous edit).");
