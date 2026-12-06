import type { TokenProvider } from "../auth/token-provider.ts";
import { createApiClient } from "./api-client.ts";
import { CatalogService } from "./services/catalog.service.ts";
import { LibraryService } from "./services/library.service.ts";
import { PlayerService } from "./services/player.service.ts";
import { PlaylistService } from "./services/playlist.service.ts";
import { UserService } from "./services/user.service.ts";

/** The Web API services, sharing one authenticated axios instance. */
export class SpotifyClient {
  readonly catalog: CatalogService;
  readonly player: PlayerService;
  readonly library: LibraryService;
  readonly playlists: PlaylistService;
  readonly user: UserService;

  constructor(tokens: TokenProvider, apiBaseUrl: string) {
    const http = createApiClient(tokens, apiBaseUrl);
    this.catalog = new CatalogService(http);
    this.player = new PlayerService(http);
    this.library = new LibraryService(http);
    this.playlists = new PlaylistService(http, this.library);
    this.user = new UserService(http);
  }
}
