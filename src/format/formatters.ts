import type { CatalogItem, Named, Page, PlaylistEntry } from "../spotify/types.ts";

/** Compact one-line renderings: every line ends with the URI so the model can act on it. */

export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export function formatItem(item: CatalogItem): string {
  switch (item.type) {
    case "track": {
      const album = "album" in item ? ` · ${item.album.name}` : "";
      return `"${item.name}" — ${joinNames(item.artists)}${album} [${formatDuration(item.duration_ms)}] ${item.uri}`;
    }
    case "episode": {
      const show = item.show ? ` — ${item.show.name}` : "";
      return `"${item.name}"${show} [${formatDuration(item.duration_ms)}] ${item.uri}`;
    }
    case "chapter": {
      return `"${item.name}" [${formatDuration(item.duration_ms)}] ${item.uri}`;
    }
    case "album": {
      const year = item.release_date ? ` (${item.release_date.slice(0, 4)})` : "";
      return `"${item.name}" — ${joinNames(item.artists)}${year} ${item.uri}`;
    }
    case "artist": {
      const genres = item.genres?.length ? ` (${item.genres.slice(0, 3).join(", ")})` : "";
      return `${item.name}${genres} ${item.uri}`;
    }
    case "playlist": {
      return formatPlaylist(item);
    }
    case "show": {
      return `"${item.name}"${item.publisher ? ` — ${item.publisher}` : ""} ${item.uri}`;
    }
    case "audiobook": {
      return `"${item.name}" — ${joinNames(item.authors)} ${item.uri}`;
    }
  }
}

/** `ownerId` marks the user's own playlists, the only ones whose contents can be read or edited. */
export function formatPlaylist(
  playlist: Extract<CatalogItem, { type: "playlist" }>,
  ownerId?: string,
): string {
  const owner =
    ownerId !== undefined && playlist.owner?.id === ownerId
      ? "yours"
      : `by ${playlist.owner?.display_name ?? playlist.owner?.id ?? "unknown"}`;
  const details = [owner];
  if (playlist.items) details.push(`${playlist.items.total} items`);
  if (playlist.collaborative) details.push("collaborative");
  else if (playlist.public != null) details.push(playlist.public ? "public" : "private");
  return `"${playlist.name}" (${details.join(", ")}) ${playlist.uri}`;
}

export function formatPlaylistEntry(entry: PlaylistEntry): string {
  return entry.item ? formatItem(entry.item) : "(unavailable item)";
}

/** A numbered list; `start` is the zero-based offset of the first item. */
export function formatList<T>(items: readonly T[], render: (item: T) => string, start = 0): string {
  if (items.length === 0) return "(none)";
  return items.map((item, index) => `${start + index + 1}. ${render(item)}`).join("\n");
}

/** A paged list followed by where it is in the collection and how to fetch more. */
export function formatPage<T>(page: Page<T>, render: (item: T) => string): string {
  const first = page.offset + 1;
  const last = page.offset + page.items.length;
  const range = page.items.length > 0 ? `${first}–${last} of ${page.total}` : `0 of ${page.total}`;
  const more = page.next === null ? "" : ` More: offset=${last}.`;
  return `${formatList(page.items, render, page.offset)}\n\nShowing ${range}.${more}`;
}

function joinNames(list: readonly Named[] | undefined): string {
  return (list ?? []).map((entry) => entry.name).join(", ");
}
