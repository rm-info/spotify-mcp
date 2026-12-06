import type { AppContext } from "../app-context.ts";
import { formatItem } from "../format/formatters.ts";
import type { SearchType } from "../spotify/services/catalog.service.ts";
import { type ItemType, parseRefOf, type SpotifyRef } from "../spotify/uri.ts";

/** Resolves a device name (case-insensitive) or ID to an ID; undefined means the active device. */
export async function resolveDeviceId(
  context: AppContext,
  device: string | undefined,
): Promise<string | undefined> {
  if (device === undefined) return undefined;
  const devices = await context.spotify.player.getDevices();
  const needle = device.toLowerCase();
  const match = devices.find((entry) => entry.id === device || entry.name.toLowerCase() === needle);
  if (match?.id == null) {
    const known = devices.map((entry) => entry.name).join(", ") || "none online";
    throw new Error(`No device "${device}". Available: ${known}.`);
  }
  return match.id;
}

export interface Resolved {
  ref: SpotifyRef;
  /** A rendering of what a query matched, so the model can report the pick. */
  label: string;
}

/** Resolves either an explicit URI/URL or the best search match for `query`. */
export async function resolveTarget(
  context: AppContext,
  input: { uri?: string | undefined; query?: string | undefined },
  queryType: SearchType,
  allowed: readonly ItemType[],
): Promise<Resolved> {
  if (input.uri !== undefined) {
    const ref = parseRefOf(input.uri, allowed);
    return { ref, label: ref.uri };
  }
  if (input.query === undefined) throw new Error("Pass either `uri` or `query`.");

  const hit = await context.spotify.catalog.findFirst(input.query, queryType);
  if (!hit) throw new Error(`No ${queryType} found for "${input.query}".`);
  return { ref: parseRefOf(hit.uri, allowed), label: formatItem(hit) };
}

/** Parses a list of references, all of which must be of an allowed type. */
export function parseUris(inputs: readonly string[], allowed: readonly ItemType[]): string[] {
  return inputs.map((input) => parseRefOf(input, allowed).uri);
}
