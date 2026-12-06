import { resolveSettings } from "../config/settings.ts";
import type { Storage, StoredToken } from "../config/storage.ts";
import type { AccountsClient } from "./accounts-client.ts";
import { AuthRequiredError } from "./errors.ts";

/** Refresh this long before the access token actually expires. */
const EXPIRY_SKEW_MS = 60_000;

/** Hands out valid access tokens; concurrent callers share one refresh. */
export class TokenProvider {
  private readonly storage: Storage;
  private readonly accounts: AccountsClient;
  private refreshing: Promise<StoredToken> | undefined;

  constructor(storage: Storage, accounts: AccountsClient) {
    this.storage = storage;
    this.accounts = accounts;
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    const token = await this.storage.token.read();
    if (!token) throw new AuthRequiredError();

    const { clientId } = await resolveSettings(this.storage);
    if (clientId !== undefined && clientId !== token.clientId) {
      throw new AuthRequiredError("The configured Client ID changed since login. Call `authenticate` again.");
    }
    if (!forceRefresh && token.expiresAt - EXPIRY_SKEW_MS > Date.now()) return token.accessToken;

    this.refreshing ??= this.refresh(token).finally(() => {
      this.refreshing = undefined;
    });
    const refreshed = await this.refreshing;
    return refreshed.accessToken;
  }

  private async refresh(token: StoredToken): Promise<StoredToken> {
    try {
      const next = await this.accounts.requestToken(
        token.clientId,
        { grant_type: "refresh_token", refresh_token: token.refreshToken },
        token,
      );
      await this.storage.token.write(next);
      return next;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new AuthRequiredError(`${reason}. Call \`authenticate\` to log in again.`, { cause: error });
    }
  }
}
