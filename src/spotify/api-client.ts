import { setTimeout as sleep } from "node:timers/promises";

import axios, { type AxiosError, type AxiosInstance } from "axios";

import type { TokenProvider } from "../auth/token-provider.ts";
import { toSpotifyError } from "./errors.ts";

declare module "axios" {
  interface InternalAxiosRequestConfig {
    /** Set once a request has been retried, so it is retried at most once. */
    retried?: boolean;
  }
}

const REQUEST_TIMEOUT_MS = 15_000;
/** Longest Retry-After (seconds) worth waiting out inside a single tool call. */
const MAX_RETRY_AFTER_S = 10;

/**
 * Creates the Web API axios instance: injects the bearer token, retries once after a
 * 401 (forcing a token refresh) or a short 429, and maps failures to SpotifyApiError.
 */
export function createApiClient(tokens: TokenProvider, baseUrl: string): AxiosInstance {
  const client = axios.create({ baseURL: baseUrl, timeout: REQUEST_TIMEOUT_MS });

  client.interceptors.request.use(async (config) => {
    config.headers.Authorization = `Bearer ${await tokens.getAccessToken(config.retried)}`;
    return config;
  });

  client.interceptors.response.use(undefined, async (error: unknown) => {
    if (!axios.isAxiosError(error)) throw toSpotifyError(error);
    const delayMs = retryDelayMs(error);
    if (delayMs === undefined || !error.config) throw toSpotifyError(error);

    error.config.retried = true;
    await sleep(delayMs);
    return client.request(error.config);
  });

  return client;
}

/** Milliseconds to wait before the single retry, or undefined when the failure is final. */
function retryDelayMs(error: AxiosError): number | undefined {
  if (error.config?.retried) return undefined;
  switch (error.response?.status) {
    case 401: {
      return 0;
    }
    case 429: {
      const retryAfter = Number(error.response.headers["retry-after"] ?? 1);
      return retryAfter <= MAX_RETRY_AFTER_S ? retryAfter * 1000 : undefined;
    }
    default: {
      return undefined;
    }
  }
}
