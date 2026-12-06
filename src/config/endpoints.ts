/** Base URLs of the Spotify services; injectable so tests can point them at a local fake. */
export interface Endpoints {
  apiBaseUrl: string;
  accountsBaseUrl: string;
}

export const SPOTIFY_ENDPOINTS: Endpoints = {
  apiBaseUrl: "https://api.spotify.com/v1",
  accountsBaseUrl: "https://accounts.spotify.com",
};
