export const ITEM_TYPES = [
  "track",
  "album",
  "artist",
  "playlist",
  "show",
  "episode",
  "audiobook",
  "user",
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export interface SpotifyRef {
  type: ItemType;
  id: string;
  uri: string;
}

const ID_PATTERN = /^[A-Za-z0-9]+$/;
const URL_PATTERN = /^(?:https?:\/\/)?open\.spotify\.com\//i;

/**
 * Parses a Spotify URI (`spotify:track:<id>`), an open.spotify.com URL (with an optional
 * `intl-xx/` segment and query string), or a bare ID of `fallbackType`.
 */
export function parseRef(input: string, fallbackType?: ItemType): SpotifyRef {
  const raw = input.trim();
  const [type, id] = raw.startsWith("spotify:")
    ? splitUri(raw)
    : URL_PATTERN.test(raw)
      ? splitUrl(raw)
      : [fallbackType, raw];

  if (type === undefined) {
    throw new Error(`"${input}" is not a Spotify URI or URL; pass one like spotify:track:<id>`);
  }
  if (!isItemType(type)) throw new Error(`Unsupported Spotify item type "${type}" in "${input}"`);
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid Spotify ID in "${input}"`);
  return { type, id, uri: `spotify:${type}:${id}` };
}

/** Like parseRef, but rejects other item types, so a playlist URL cannot pass as a track. */
export function parseRefOf(input: string, allowed: readonly ItemType[]): SpotifyRef {
  const ref = parseRef(input, allowed.length === 1 ? allowed[0] : undefined);
  if (!allowed.includes(ref.type)) {
    throw new Error(`Expected a ${allowed.join(" or ")}, got a ${ref.type}: "${input}"`);
  }
  return ref;
}

function splitUri(uri: string): [string | undefined, string] {
  const parts = uri.split(":");
  // Legacy form: spotify:user:<name>:playlist:<id>.
  if (parts[1] === "user" && parts[3] === "playlist") return ["playlist", parts[4] ?? ""];
  return [parts[1], parts[2] ?? ""];
}

function splitUrl(raw: string): [string | undefined, string] {
  const url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0]?.startsWith("intl-")) segments.shift();
  return [segments[0], segments[1] ?? ""];
}

function isItemType(value: string): value is ItemType {
  return ITEM_TYPES.some((type) => type === value);
}
