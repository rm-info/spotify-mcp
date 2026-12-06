import type { AxiosInstance } from "axios";

import type { CatalogItem, Page, PageRequest, SearchResponse } from "../types.ts";
import type { ItemType, SpotifyRef } from "../uri.ts";

export const SEARCH_TYPES = ["track", "album", "artist", "playlist", "show", "episode", "audiobook"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** Sub-collections reachable from an item (playlist contents live in PlaylistService). */
const CHILD_COLLECTIONS: Partial<Record<ItemType, string>> = {
  album: "tracks",
  artist: "albums",
  show: "episodes",
  audiobook: "chapters",
};

/** Search and item lookups. */
export class CatalogService {
  private readonly http: AxiosInstance;

  constructor(http: AxiosInstance) {
    this.http = http;
  }

  async search(query: string, types: readonly SearchType[], page: PageRequest = {}): Promise<SearchResponse> {
    const { data } = await this.http.get<SearchResponse>("/search", {
      params: { q: query, type: types.join(","), ...page },
    });
    return data;
  }

  /** First hit for `query` of `type`, or undefined when nothing matches. */
  async findFirst(query: string, type: SearchType): Promise<CatalogItem | undefined> {
    const result = await this.search(query, [type], { limit: 1 });
    return result[`${type}s`]?.items.find((item) => item !== null);
  }

  async getItem(ref: SpotifyRef): Promise<CatalogItem> {
    const { data } = await this.http.get<CatalogItem>(`/${ref.type}s/${ref.id}`);
    return data;
  }

  /** Album tracks, artist albums, show episodes, or audiobook chapters; undefined for other types. */
  async getChildren(ref: SpotifyRef, page: PageRequest = {}): Promise<Page<CatalogItem> | undefined> {
    const collection = CHILD_COLLECTIONS[ref.type];
    if (collection === undefined) return undefined;
    const { data } = await this.http.get<Page<CatalogItem>>(`/${ref.type}s/${ref.id}/${collection}`, {
      params: page,
    });
    return data;
  }
}
