import type { Storage } from "./storage.ts";

export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8888/callback";

export interface Settings {
  clientId: string | undefined;
  redirectUri: string;
}

/** Environment variables win over the stored config. */
export async function resolveSettings(storage: Storage, env = process.env): Promise<Settings> {
  const stored = (await storage.config.read()) ?? {};
  return {
    clientId: env["SPOTIFY_CLIENT_ID"] ?? stored.clientId,
    redirectUri: env["SPOTIFY_REDIRECT_URI"] ?? stored.redirectUri ?? DEFAULT_REDIRECT_URI,
  };
}

/** Remembers the Client ID for later runs, keeping the rest of the stored config. */
export async function storeClientId(storage: Storage, clientId: string): Promise<void> {
  const stored = (await storage.config.read()) ?? {};
  await storage.config.write({ ...stored, clientId });
}
