import { AccountsClient } from "./auth/accounts-client.ts";
import { LoginFlow } from "./auth/login-flow.ts";
import { TokenProvider } from "./auth/token-provider.ts";
import { type Endpoints, SPOTIFY_ENDPOINTS } from "./config/endpoints.ts";
import { Storage } from "./config/storage.ts";
import { SpotifyClient } from "./spotify/spotify-client.ts";

/** The object graph shared by the CLI and the MCP tools. */
export interface AppContext {
  storage: Storage;
  login: LoginFlow;
  spotify: SpotifyClient;
}

export interface AppContextOptions {
  storage?: Storage;
  endpoints?: Endpoints;
}

export function createAppContext({
  storage = new Storage(),
  endpoints = SPOTIFY_ENDPOINTS,
}: AppContextOptions = {}): AppContext {
  const accounts = new AccountsClient(endpoints.accountsBaseUrl);
  return {
    storage,
    login: new LoginFlow(storage, accounts),
    spotify: new SpotifyClient(new TokenProvider(storage, accounts), endpoints.apiBaseUrl),
  };
}
