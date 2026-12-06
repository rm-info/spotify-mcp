import axios from "axios";

interface ErrorBody {
  error?: string | { message?: string; reason?: string };
}

export class SpotifyApiError extends Error {
  override readonly name = "SpotifyApiError";
  readonly status: number;
  readonly reason: string | undefined;

  constructor(message: string, status: number, reason: string | undefined, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
    this.reason = reason;
  }
}

/** Turns an axios failure into a SpotifyApiError whose message tells the model how to recover. */
export function toSpotifyError(error: unknown): Error {
  if (!axios.isAxiosError<ErrorBody | undefined>(error) || !error.response) {
    return error instanceof Error ? error : new Error(String(error), { cause: error });
  }
  const { status, data } = error.response;
  const body = typeof data?.error === "string" ? { message: data.error } : (data?.error ?? {});
  const message = body.message ?? error.message;
  const reason = "reason" in body ? body.reason : undefined;
  return new SpotifyApiError(describe(status, message, reason), status, reason, { cause: error });
}

function describe(status: number, message: string, reason: string | undefined): string {
  if (reason === "NO_ACTIVE_DEVICE" || (status === 404 && /device/i.test(message))) {
    return "No active Spotify device. Open Spotify somewhere (or transfer playback with the `devices` tool), then retry.";
  }
  if (reason === "PREMIUM_REQUIRED") return "Spotify Premium is required for playback control.";
  if (status === 403 && /scope/i.test(message)) {
    return `${message}. Call \`authenticate\` again to grant the missing permission.`;
  }
  return `Spotify API ${status}: ${message}`;
}
