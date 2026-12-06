import type { AxiosInstance } from "axios";

import type { Device, PlaybackState, PlayHistory, QueueState, RepeatMode } from "../types.ts";

export interface PlayTarget {
  /** Album, playlist, artist, show, or audiobook to play. */
  contextUri?: string | undefined;
  /** Tracks or episodes to play, in order. */
  uris?: string[] | undefined;
  /** Where to start inside `contextUri`. */
  offset?: { position: number } | { uri: string } | undefined;
}

/** Playback control. Every command targets `deviceId`, or the active device when omitted. */
export class PlayerService {
  private readonly http: AxiosInstance;

  constructor(http: AxiosInstance) {
    this.http = http;
  }

  /** Undefined when nothing is playing on any device. */
  async getState(): Promise<PlaybackState | undefined> {
    const { data } = await this.http.get<PlaybackState | "">("/me/player");
    return data === "" ? undefined : data;
  }

  async getDevices(): Promise<Device[]> {
    const { data } = await this.http.get<{ devices: Device[] }>("/me/player/devices");
    return data.devices;
  }

  async transfer(deviceId: string, play: boolean): Promise<void> {
    await this.http.put("/me/player", { device_ids: [deviceId], play });
  }

  /** Starts `target`, or resumes the current context when it is empty. */
  async play(target: PlayTarget, deviceId?: string): Promise<void> {
    const body = { context_uri: target.contextUri, uris: target.uris, offset: target.offset };
    await this.http.put("/me/player/play", body, { params: { device_id: deviceId } });
  }

  async pause(deviceId?: string): Promise<void> {
    await this.command("put", "pause", { device_id: deviceId });
  }

  async next(deviceId?: string): Promise<void> {
    await this.command("post", "next", { device_id: deviceId });
  }

  async previous(deviceId?: string): Promise<void> {
    await this.command("post", "previous", { device_id: deviceId });
  }

  async seek(positionMs: number, deviceId?: string): Promise<void> {
    await this.command("put", "seek", { position_ms: positionMs, device_id: deviceId });
  }

  async setVolume(percent: number, deviceId?: string): Promise<void> {
    await this.command("put", "volume", { volume_percent: percent, device_id: deviceId });
  }

  async setShuffle(enabled: boolean, deviceId?: string): Promise<void> {
    await this.command("put", "shuffle", { state: enabled, device_id: deviceId });
  }

  async setRepeat(mode: RepeatMode, deviceId?: string): Promise<void> {
    await this.command("put", "repeat", { state: mode, device_id: deviceId });
  }

  async getQueue(): Promise<QueueState> {
    const { data } = await this.http.get<QueueState>("/me/player/queue");
    return data;
  }

  async addToQueue(uri: string, deviceId?: string): Promise<void> {
    await this.command("post", "queue", { uri, device_id: deviceId });
  }

  async getRecentlyPlayed(limit: number): Promise<PlayHistory[]> {
    const { data } = await this.http.get<{ items: PlayHistory[] }>("/me/player/recently-played", {
      params: { limit },
    });
    return data.items;
  }

  /** Player commands carry everything in the query string and have no body. */
  private async command(
    method: "put" | "post",
    action: string,
    params: Record<string, string | number | boolean | undefined>,
  ): Promise<void> {
    await this.http.request({ method, url: `/me/player/${action}`, params });
  }
}
