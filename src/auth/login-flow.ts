import { createHash, randomBytes } from "node:crypto";

import { resolveSettings } from "../config/settings.ts";
import type { Storage, StoredToken } from "../config/storage.ts";
import type { AccountsClient } from "./accounts-client.ts";
import { listenForCallback } from "./callback-server.ts";

/** How long a started login keeps listening for the browser redirect. */
const LOGIN_WINDOW_MS = 10 * 60_000;
const LOOPBACK_HOSTS: Record<string, true> = { "127.0.0.1": true, "[::1]": true };

export interface PendingLogin {
  /** The URL the user must open to approve access. */
  url: string;
  done: Promise<StoredToken>;
}

/** Runs the PKCE authorization-code flow; a login already in progress is reused. */
export class LoginFlow {
  private readonly storage: Storage;
  private readonly accounts: AccountsClient;
  private pending: PendingLogin | undefined;

  constructor(storage: Storage, accounts: AccountsClient) {
    this.storage = storage;
    this.accounts = accounts;
  }

  async start(): Promise<PendingLogin> {
    if (this.pending) return this.pending;

    const { clientId, redirectUri } = await resolveSettings(this.storage);
    if (clientId === undefined) {
      throw new Error(
        "No Spotify Client ID configured. Pass `client_id` to `authenticate`, set SPOTIFY_CLIENT_ID, or run `spotify-mcp auth --client-id <id>`.",
      );
    }
    const redirect = parseLoopbackRedirect(redirectUri);
    const verifier = randomBytes(64).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const { code } = listenForCallback(redirect, state, LOGIN_WINDOW_MS);

    const done = code
      .then((received) =>
        this.accounts.requestToken(clientId, {
          grant_type: "authorization_code",
          code: received,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }),
      )
      .then(async (token) => {
        await this.storage.token.write(token);
        return token;
      })
      .finally(() => {
        this.pending = undefined;
      });
    // A caller that stops waiting must not crash the process with an unhandled rejection.
    done.catch(() => undefined);

    const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
    this.pending = { url: this.accounts.authorizeUrl({ clientId, redirectUri, codeChallenge, state }), done };
    return this.pending;
  }
}

/** Spotify only accepts http redirects to a loopback IP literal, not `localhost`. */
function parseLoopbackRedirect(redirectUri: string): URL {
  const redirect = new URL(redirectUri);
  if (redirect.protocol !== "http:" || !LOOPBACK_HOSTS[redirect.hostname]) {
    throw new Error(
      `Redirect URI must be a loopback http URL such as http://127.0.0.1:8888/callback, got ${redirectUri}`,
    );
  }
  return redirect;
}
