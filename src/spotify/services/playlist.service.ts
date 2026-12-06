import type { AxiosInstance } from "axios";

import { batches } from "../../util/batch.ts";
import type { Page, PageRequest, Playlist, PlaylistEntry, SnapshotResponse } from "../types.ts";
import type { LibraryService } from "./library.service.ts";

/** Playlist item endpoints accept at most this many items per call. */
const ITEMS_BATCH = 100;

export interface PlaylistDetails {
  name?: string | undefined;
  description?: string | undefined;
  public?: boolean | undefined;
  collaborative?: boolean | undefined;
}

export interface ReorderRequest {
  rangeStart: number;
  insertBefore: number;
  rangeLength?: number | undefined;
  snapshotId?: string | undefined;
}

/** Playlists on the post-February-2026 endpoints (`/me/playlists`, `/playlists/{id}/items`). */
export class PlaylistService {
  private readonly http: AxiosInstance;
  private readonly library: LibraryService;

  constructor(http: AxiosInstance, library: LibraryService) {
    this.http = http;
    this.library = library;
  }

  async listMine(page: PageRequest = {}): Promise<Page<Playlist>> {
    const { data } = await this.http.get<Page<Playlist>>("/me/playlists", { params: page });
    return data;
  }

  async get(id: string): Promise<Playlist> {
    const { data } = await this.http.get<Playlist>(`/playlists/${id}`);
    return data;
  }

  /** Contents are only readable for playlists the user owns or collaborates on. */
  async getItems(id: string, page: PageRequest = {}): Promise<Page<PlaylistEntry>> {
    const { data } = await this.http.get<Page<PlaylistEntry>>(`/playlists/${id}/items`, { params: page });
    return data;
  }

  async create(details: PlaylistDetails & { name: string }): Promise<Playlist> {
    const { data } = await this.http.post<Playlist>("/me/playlists", details);
    return data;
  }

  async updateDetails(id: string, details: PlaylistDetails): Promise<void> {
    await this.http.put(`/playlists/${id}`, details);
  }

  /** Appends `uris`, or inserts them in order starting at `position`. Returns the last snapshot ID. */
  async addItems(id: string, uris: readonly string[], position?: number): Promise<string | undefined> {
    let snapshotId: string | undefined;
    let insertAt = position;
    for (const batch of batches(uris, ITEMS_BATCH)) {
      const { data } = await this.http.post<SnapshotResponse>(`/playlists/${id}/items`, {
        uris: batch,
        position: insertAt,
      });
      snapshotId = data.snapshot_id;
      if (insertAt !== undefined) insertAt += batch.length;
    }
    return snapshotId;
  }

  /** Removes every occurrence of each URI. */
  async removeItems(id: string, uris: readonly string[], snapshotId?: string): Promise<string | undefined> {
    let latest = snapshotId;
    for (const batch of batches(uris, ITEMS_BATCH)) {
      const { data } = await this.http.delete<SnapshotResponse>(`/playlists/${id}/items`, {
        data: { items: batch.map((uri) => ({ uri })), snapshot_id: latest },
      });
      latest = data.snapshot_id;
    }
    return latest;
  }

  async reorder(id: string, request: ReorderRequest): Promise<string> {
    const { data } = await this.http.put<SnapshotResponse>(`/playlists/${id}/items`, {
      range_start: request.rangeStart,
      insert_before: request.insertBefore,
      range_length: request.rangeLength,
      snapshot_id: request.snapshotId,
    });
    return data.snapshot_id;
  }

  /** Replaces the whole playlist; an empty list clears it. */
  async replaceItems(id: string, uris: readonly string[]): Promise<string | undefined> {
    const [first = [], ...rest] = batches(uris, ITEMS_BATCH);
    const { data } = await this.http.put<SnapshotResponse>(`/playlists/${id}/items`, { uris: first });
    const appended = await this.addItems(id, rest.flat());
    return appended ?? data.snapshot_id;
  }

  /** Spotify has no hard delete: removing a playlist from the library unfollows it. */
  async delete(id: string): Promise<void> {
    await this.library.remove([`spotify:playlist:${id}`]);
  }
}
