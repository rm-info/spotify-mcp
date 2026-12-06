import type { AxiosInstance } from "axios";

import { batches } from "../../util/batch.ts";
import type { Artist, CursorPage, Page, PageRequest, SavedItem } from "../types.ts";

/** /me/library accepts at most this many URIs per call. */
const LIBRARY_BATCH = 40;

export const SAVED_KINDS = ["tracks", "albums", "shows", "episodes", "audiobooks"] as const;
export type SavedKind = (typeof SAVED_KINDS)[number];

/** The user's library: saved items, followed artists, and the unified save/remove endpoints. */
export class LibraryService {
  private readonly http: AxiosInstance;

  constructor(http: AxiosInstance) {
    this.http = http;
  }

  async listSaved(kind: SavedKind, page: PageRequest = {}): Promise<Page<SavedItem>> {
    const { data } = await this.http.get<Page<SavedItem>>(`/me/${kind}`, { params: page });
    return data;
  }

  async listFollowedArtists(limit: number, after?: string): Promise<CursorPage<Artist>> {
    const { data } = await this.http.get<{ artists: CursorPage<Artist> }>("/me/following", {
      params: { type: "artist", limit, after },
    });
    return data.artists;
  }

  /** Saves tracks, albums, shows, episodes, audiobooks, playlists, or follows artists and users. */
  async save(uris: readonly string[]): Promise<void> {
    for (const batch of batches(uris, LIBRARY_BATCH)) {
      await this.http.put("/me/library", undefined, { params: { uris: batch.join(",") } });
    }
  }

  /** Removes items from the library; for a playlist this unfollows (deletes) it. */
  async remove(uris: readonly string[]): Promise<void> {
    for (const batch of batches(uris, LIBRARY_BATCH)) {
      await this.http.delete("/me/library", { params: { uris: batch.join(",") } });
    }
  }

  /** Whether each URI is saved or followed, in input order. */
  async contains(uris: readonly string[]): Promise<boolean[]> {
    const results: boolean[] = [];
    for (const batch of batches(uris, LIBRARY_BATCH)) {
      const { data } = await this.http.get<boolean[]>("/me/library/contains", {
        params: { uris: batch.join(",") },
      });
      results.push(...data);
    }
    return results;
  }
}
