import type { AxiosInstance } from "axios";

import type { Artist, Page, PageRequest, Track, User } from "../types.ts";

export const TIME_RANGES = ["short_term", "medium_term", "long_term"] as const;
export type TimeRange = (typeof TIME_RANGES)[number];

/** The logged-in user's profile and listening stats. */
export class UserService {
  private readonly http: AxiosInstance;
  private profile: Promise<User> | undefined;

  constructor(http: AxiosInstance) {
    this.http = http;
  }

  /** Cached for the life of the process; a failed lookup is retried on the next call. */
  async getProfile(): Promise<User> {
    this.profile ??= this.http.get<User>("/me").then(
      ({ data }) => data,
      (error: unknown) => {
        this.profile = undefined;
        throw error;
      },
    );
    return this.profile;
  }

  async getTopTracks(timeRange: TimeRange, page: PageRequest = {}): Promise<Page<Track>> {
    const { data } = await this.http.get<Page<Track>>("/me/top/tracks", {
      params: { time_range: timeRange, ...page },
    });
    return data;
  }

  async getTopArtists(timeRange: TimeRange, page: PageRequest = {}): Promise<Page<Artist>> {
    const { data } = await this.http.get<Page<Artist>>("/me/top/artists", {
      params: { time_range: timeRange, ...page },
    });
    return data;
  }
}
