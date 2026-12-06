import axios, { type AxiosInstance } from "axios";
import { z } from "zod";

import type { StoredToken } from "../config/storage.ts";
import { SCOPES } from "./scopes.ts";

const REQUEST_TIMEOUT_MS = 15_000;

const tokenResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number(),
  scope: z.string().optional(),
});

const tokenErrorSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
});

export type Grant =
  | { grant_type: "authorization_code"; code: string; redirect_uri: string; code_verifier: string }
  | { grant_type: "refresh_token"; refresh_token: string };

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}

/** The Spotify accounts service: the PKCE authorize URL and the token endpoint (no client secret). */
export class AccountsClient {
  private readonly baseUrl: string;
  private readonly http: AxiosInstance;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
    this.http = axios.create({ baseURL: baseUrl, timeout: REQUEST_TIMEOUT_MS });
  }

  authorizeUrl(request: AuthorizeRequest): string {
    const url = new URL("/authorize", this.baseUrl);
    url.search = new URLSearchParams({
      client_id: request.clientId,
      response_type: "code",
      redirect_uri: request.redirectUri,
      code_challenge_method: "S256",
      code_challenge: request.codeChallenge,
      state: request.state,
      scope: SCOPES.join(" "),
    }).toString();
    return url.toString();
  }

  /**
   * Trades a grant for tokens. `previous` supplies the refresh token and scope
   * when Spotify does not rotate them.
   */
  async requestToken(clientId: string, grant: Grant, previous?: StoredToken): Promise<StoredToken> {
    let data: unknown;
    try {
      ({ data } = await this.http.post<unknown>(
        "/api/token",
        new URLSearchParams({ ...grant, client_id: clientId }),
      ));
    } catch (error) {
      if (!axios.isAxiosError(error) || !error.response) throw error;
      const body = tokenErrorSchema.safeParse(error.response.data).data;
      const detail = body?.error_description ?? body?.error ?? error.message;
      throw new Error(`Spotify token request failed (${error.response.status}): ${detail}`, { cause: error });
    }

    const body = tokenResponseSchema.parse(data);
    const refreshToken = body.refresh_token ?? previous?.refreshToken;
    if (refreshToken === undefined) throw new Error("Spotify returned no refresh token");
    return {
      clientId,
      accessToken: body.access_token,
      refreshToken,
      expiresAt: Date.now() + body.expires_in * 1000,
      scope: body.scope ?? previous?.scope ?? "",
    };
  }
}
