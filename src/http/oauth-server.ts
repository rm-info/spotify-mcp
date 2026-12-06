import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { IssuedToken, OAuthClient, OAuthState, Storage } from "../config/storage.ts";
import { verifyPassword } from "./password.ts";

/**
 * A single-user OAuth 2.1 authorization server, just enough for Claude's connector client:
 * Dynamic Client Registration, authorization code with S256 PKCE, and rotating refresh tokens.
 * The consent page asks for one password, set with `spotify-mcp set-password`.
 */

const ACCESS_TOKEN_TTL_MS = 60 * 60_000;
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60_000;
const CODE_TTL_MS = 5 * 60_000;
const MAX_CLIENTS = 50;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60_000;
export const SCOPE = "spotify";

/** Redirect URIs Claude uses: the hosted apps' fixed callback, and Claude Code's loopback on any port. */
export function isAllowedRedirect(uri: string): boolean {
  if (uri === "https://claude.ai/api/mcp/auth_callback") return true;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
    url.pathname === "/callback"
  );
}

export interface Reply {
  status: number;
  headers?: Record<string, string>;
  /** A JSON value, or a string sent as HTML. */
  body?: unknown;
}

interface PendingCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  expiresAt: number;
}

const sha256 = (value: string): string => createHash("sha256").update(value).digest("base64url");
const newSecret = (): string => randomBytes(32).toString("base64url");
const oauthError = (status: number, error: string, description?: string): Reply => ({
  status,
  headers: { "Cache-Control": "no-store" },
  body: description === undefined ? { error } : { error, error_description: description },
});

export class OAuthServer {
  readonly issuer: string;
  readonly resource: string;
  private readonly storage: Storage;
  private readonly now: () => number;
  private readonly codes = new Map<string, PendingCode>();
  private failures: number[] = [];
  private state: OAuthState | undefined;
  /** Serializes writes so concurrent token requests cannot lose each other's changes. */
  private writing: Promise<void> = Promise.resolve();

  constructor(storage: Storage, publicUrl: URL, now: () => number = Date.now) {
    this.storage = storage;
    this.issuer = publicUrl.origin;
    this.resource = `${this.issuer}/mcp`;
    this.now = now;
  }

  get resourceMetadataUrl(): string {
    return `${this.issuer}/.well-known/oauth-protected-resource/mcp`;
  }

  protectedResourceMetadata(): Reply {
    return {
      status: 200,
      body: {
        resource: this.resource,
        authorization_servers: [this.issuer],
        scopes_supported: [SCOPE],
        bearer_methods_supported: ["header"],
      },
    };
  }

  authorizationServerMetadata(): Reply {
    return {
      status: 200,
      body: {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        registration_endpoint: `${this.issuer}/register`,
        scopes_supported: [SCOPE],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256"],
      },
    };
  }

  /** RFC 7591 registration; only Claude's redirect URIs are accepted. */
  async register(body: unknown): Promise<Reply> {
    const request = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    const uris = request["redirect_uris"];
    if (!Array.isArray(uris) || uris.length === 0 || !uris.every((uri) => typeof uri === "string")) {
      return oauthError(400, "invalid_redirect_uri", "redirect_uris is required.");
    }
    const redirectUris: string[] = uris;
    const rejected = redirectUris.find((uri) => !isAllowedRedirect(uri));
    if (rejected !== undefined) {
      return oauthError(400, "invalid_redirect_uri", `Redirect URI not allowed: ${rejected}`);
    }
    const name =
      typeof request["client_name"] === "string" ? request["client_name"].slice(0, 100) : undefined;
    const clientId = newSecret();
    const createdAt = this.now();

    await this.update((state) => {
      const client: OAuthClient =
        name === undefined ? { redirectUris, createdAt } : { redirectUris, name, createdAt };
      state.clients[clientId] = client;
      // Registration is open to anyone with the URL, so keep the list bounded.
      const ids = Object.keys(state.clients).sort(
        (a, b) => (state.clients[a]?.createdAt ?? 0) - (state.clients[b]?.createdAt ?? 0),
      );
      for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CLIENTS))) {
        Reflect.deleteProperty(state.clients, id);
      }
    });

    return {
      status: 201,
      headers: { "Cache-Control": "no-store" },
      body: {
        client_id: clientId,
        client_id_issued_at: Math.floor(createdAt / 1000),
        redirect_uris: redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...(name === undefined ? {} : { client_name: name }),
      },
    };
  }

  /** GET /authorize: validates the request, then shows the password form. */
  async authorizePage(params: URLSearchParams): Promise<Reply> {
    const checked = await this.checkAuthorizeRequest(params);
    if ("error" in checked) return page(400, errorPage(checked.error));
    return page(200, consentPage(params, checked.client, checked.redirectUri));
  }

  /** POST /authorize: checks the password and redirects back to Claude with a code. */
  async authorizeSubmit(form: URLSearchParams): Promise<Reply> {
    const checked = await this.checkAuthorizeRequest(form);
    if ("error" in checked) return page(400, errorPage(checked.error));
    const { client, redirectUri } = checked;
    const back = new URL(redirectUri);
    const state = form.get("state");
    if (state !== null) back.searchParams.set("state", state);

    if (form.get("action") === "deny") {
      back.searchParams.set("error", "access_denied");
      return { status: 302, headers: { Location: back.toString() } };
    }

    const now = this.now();
    this.failures = this.failures.filter((at) => now - at < LOCKOUT_MS);
    if (this.failures.length >= MAX_FAILURES) {
      return page(429, consentPage(form, client, redirectUri, "Trop d'essais. Réessaie dans 15 minutes."));
    }
    const stored = await this.storage.password.read();
    if (!stored) return page(500, errorPage("Aucun mot de passe configuré sur le serveur."));
    if (!(await verifyPassword(form.get("password") ?? "", stored))) {
      this.failures.push(now);
      return page(401, consentPage(form, client, redirectUri, "Mot de passe incorrect."));
    }
    this.failures = [];

    const code = newSecret();
    this.codes.set(code, {
      clientId: form.get("client_id") ?? "",
      redirectUri,
      codeChallenge: form.get("code_challenge") ?? "",
      expiresAt: now + CODE_TTL_MS,
    });
    back.searchParams.set("code", code);
    back.searchParams.set("iss", this.issuer);
    return { status: 302, headers: { Location: back.toString() } };
  }

  /** POST /token for both grants. */
  async token(form: URLSearchParams): Promise<Reply> {
    const clientId = form.get("client_id");
    if (clientId === null || !(await this.readState()).clients[clientId]) {
      return oauthError(401, "invalid_client");
    }
    switch (form.get("grant_type")) {
      case "authorization_code":
        return this.exchangeCode(form, clientId);
      case "refresh_token":
        return this.refresh(form, clientId);
      default:
        return oauthError(400, "unsupported_grant_type");
    }
  }

  /** True when the Authorization header carries a live access token. */
  async verifyAccess(authorization: string | undefined): Promise<boolean> {
    const match = /^Bearer (\S+)$/i.exec(authorization ?? "");
    if (!match?.[1]) return false;
    const issued = (await this.readState()).tokens[sha256(match[1])];
    return issued?.kind === "access" && issued.expiresAt > this.now();
  }

  private async exchangeCode(form: URLSearchParams, clientId: string): Promise<Reply> {
    const code = form.get("code") ?? "";
    const pending = this.codes.get(code);
    this.codes.delete(code); // single use, even when the exchange fails
    if (!pending || pending.expiresAt <= this.now() || pending.clientId !== clientId) {
      return oauthError(400, "invalid_grant", "Unknown or expired code.");
    }
    if (form.get("redirect_uri") !== pending.redirectUri) {
      return oauthError(400, "invalid_grant", "redirect_uri mismatch.");
    }
    const verifier = form.get("code_verifier") ?? "";
    if (!safeEqual(sha256(verifier), pending.codeChallenge)) {
      return oauthError(400, "invalid_grant", "PKCE verification failed.");
    }
    return this.issueTokens(clientId);
  }

  private async refresh(form: URLSearchParams, clientId: string): Promise<Reply> {
    const key = sha256(form.get("refresh_token") ?? "");
    const valid = await this.update((state) => {
      const issued = state.tokens[key];
      // Rotation: a refresh token works once.
      if (issued) Reflect.deleteProperty(state.tokens, key);
      return issued?.kind === "refresh" && issued.clientId === clientId && issued.expiresAt > this.now();
    });
    if (!valid) return oauthError(400, "invalid_grant", "Unknown or expired refresh token.");
    return this.issueTokens(clientId);
  }

  private async issueTokens(clientId: string): Promise<Reply> {
    const accessToken = newSecret();
    const refreshToken = newSecret();
    const now = this.now();
    await this.update((state) => {
      const access: IssuedToken = { kind: "access", clientId, expiresAt: now + ACCESS_TOKEN_TTL_MS };
      const refresh: IssuedToken = { kind: "refresh", clientId, expiresAt: now + REFRESH_TOKEN_TTL_MS };
      state.tokens[sha256(accessToken)] = access;
      state.tokens[sha256(refreshToken)] = refresh;
    });
    return {
      status: 200,
      headers: { "Cache-Control": "no-store" },
      body: {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MS / 1000,
        refresh_token: refreshToken,
        scope: SCOPE,
      },
    };
  }

  private async checkAuthorizeRequest(
    params: URLSearchParams,
  ): Promise<{ client: OAuthClient; redirectUri: string } | { error: string }> {
    const client = (await this.readState()).clients[params.get("client_id") ?? ""];
    if (!client)
      return { error: "Client inconnu. Supprime le connecteur dans Claude et ajoute-le à nouveau." };
    const redirectUri = params.get("redirect_uri") ?? client.redirectUris[0] ?? "";
    if (!client.redirectUris.includes(redirectUri)) return { error: "redirect_uri non enregistrée." };
    if (params.get("response_type") !== "code") return { error: "response_type doit valoir code." };
    if (params.get("code_challenge_method") !== "S256" || !params.get("code_challenge")) {
      return { error: "PKCE S256 obligatoire." };
    }
    return { client, redirectUri };
  }

  private async readState(): Promise<OAuthState> {
    this.state ??= (await this.storage.oauth.read()) ?? { clients: {}, tokens: {} };
    return this.state;
  }

  private async update<T>(change: (state: OAuthState) => T): Promise<T> {
    const run = this.writing.then(async () => {
      const state = await this.readState();
      const result = change(state);
      const now = this.now();
      for (const [key, issued] of Object.entries(state.tokens)) {
        if (issued.expiresAt <= now) Reflect.deleteProperty(state.tokens, key);
      }
      await this.storage.oauth.write(state);
      return result;
    });
    this.writing = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const page = (status: number, html: string): Reply => ({ status, headers: SECURITY_HEADERS, body: html });

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const FORWARDED = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
];

function layout(body: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spotify MCP</title>
<style>body{font-family:system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color:#191414;background:#fff}
h1{font-size:1.3rem}.box{border:1px solid #ddd;border-radius:12px;padding:1.25rem}input[type=password]{width:100%;box-sizing:border-box;padding:.6rem;font-size:1rem;margin:.5rem 0 1rem}
button{padding:.6rem 1rem;font-size:1rem;border-radius:999px;border:0;cursor:pointer}.ok{background:#1db954;color:#fff}.no{background:#eee;margin-left:.5rem}
.err{color:#b00020}code{background:#f3f3f3;padding:.1rem .3rem;border-radius:4px}
@media (prefers-color-scheme:dark){body{background:#121212;color:#eee}.box{border-color:#333}.no{background:#333;color:#eee}code{background:#222}}</style></head><body>${body}</body></html>`;
}

function consentPage(
  params: URLSearchParams,
  client: OAuthClient,
  redirectUri: string,
  error?: string,
): string {
  const hidden = FORWARDED.map((name) => {
    const value = params.get(name);
    return value === null ? "" : `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  }).join("");
  const who = escapeHtml(client.name ?? "Un client MCP");
  const host = escapeHtml(new URL(redirectUri).host);
  return layout(`<div class="box"><h1>Autoriser l'accès à ton Spotify</h1>
<p><strong>${who}</strong> demande à piloter ton compte Spotify. Tu seras renvoyé vers <code>${host}</code>.</p>
${error === undefined ? "" : `<p class="err">${escapeHtml(error)}</p>`}
<form method="post" action="/authorize">${hidden}
<label for="password">Mot de passe du serveur</label>
<input id="password" name="password" type="password" autocomplete="current-password" autofocus>
<button class="ok" name="action" value="allow">Autoriser</button><button class="no" name="action" value="deny">Refuser</button>
</form></div>`);
}

function errorPage(message: string): string {
  return layout(`<div class="box"><h1>Demande refusée</h1><p class="err">${escapeHtml(message)}</p></div>`);
}
