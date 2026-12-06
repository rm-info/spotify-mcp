/** Web API response shapes, limited to the fields this server reads. */

export interface Named {
  name: string;
}

export interface Artist extends Named {
  type: "artist";
  id: string;
  uri: string;
  genres?: string[];
}

export interface AlbumSimple extends Named {
  type: "album";
  id: string;
  uri: string;
  artists: Named[];
  release_date?: string;
  total_tracks?: number;
}

export interface TrackSimple extends Named {
  type: "track";
  id: string;
  uri: string;
  artists: Named[];
  duration_ms: number;
}

export interface Track extends TrackSimple {
  album: AlbumSimple;
}

export interface Episode extends Named {
  type: "episode";
  id: string;
  uri: string;
  duration_ms: number;
  show?: Named;
}

export interface Show extends Named {
  type: "show";
  id: string;
  uri: string;
  publisher?: string;
}

export interface Audiobook extends Named {
  type: "audiobook";
  id: string;
  uri: string;
  authors?: Named[];
}

export interface Chapter extends Named {
  type: "chapter";
  id: string;
  uri: string;
  duration_ms: number;
}

export type Playable = Track | TrackSimple | Episode;

export interface PlaylistEntry {
  added_at?: string;
  /** Renamed from `track` in February 2026; null for unavailable and local items. */
  item: Playable | null;
}

export interface Playlist extends Named {
  type: "playlist";
  id: string;
  uri: string;
  description?: string | null;
  public?: boolean | null;
  collaborative?: boolean;
  owner?: { id: string; display_name?: string | null };
  snapshot_id?: string;
  /** Renamed from `tracks` in February 2026; contents only for the user's own playlists. */
  items?: { total: number };
}

export type CatalogItem =
  Track | TrackSimple | AlbumSimple | Artist | Playlist | Show | Episode | Audiobook | Chapter;

export interface PageRequest {
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  next: string | null;
}

export interface CursorPage<T> {
  items: T[];
  next: string | null;
  total?: number;
  cursors?: { after?: string | null } | null;
}

export interface Device {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  volume_percent: number | null;
}

export type RepeatMode = "off" | "track" | "context";

export interface PlaybackState {
  device: Device;
  is_playing: boolean;
  shuffle_state: boolean;
  repeat_state: RepeatMode;
  progress_ms: number | null;
  item: Playable | null;
  context: { uri: string; type: string } | null;
}

export interface QueueState {
  currently_playing: Playable | null;
  queue: Playable[];
}

export interface PlayHistory {
  played_at: string;
  track: Track;
}

export interface User {
  id: string;
  display_name: string | null;
}

export interface SnapshotResponse {
  snapshot_id: string;
}

/** Saved-item wrappers of GET /me/{tracks,albums,shows,episodes,audiobooks}. */
export interface SavedItem {
  added_at: string;
  track?: Track;
  album?: AlbumSimple;
  show?: Show;
  episode?: Episode;
  audiobook?: Audiobook;
}

export interface SearchResponse {
  tracks?: Page<Track | null>;
  albums?: Page<AlbumSimple | null>;
  artists?: Page<Artist | null>;
  playlists?: Page<Playlist | null>;
  shows?: Page<Show | null>;
  episodes?: Page<Episode | null>;
  audiobooks?: Page<Audiobook | null>;
}
