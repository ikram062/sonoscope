/**
 * Full songs through Spotify (personal use, needs Premium): sign in with PKCE in the
 * browser (no secret, no server), find the catalogue song on Spotify, and play it in
 * this page with the Web Playback SDK. When the SDK can't start (it sometimes hangs
 * for apps in Spotify's development mode), the song plays on your open Spotify app
 * instead, through Spotify Connect, and this page follows its position.
 *
 * Setup: a Spotify developer app (developer.spotify.com/dashboard) with the Web API
 * and Web Playback SDK ticked and the redirect URI http://[::1]:5173/spotify/callback
 * (Spotify refuses "localhost"; Vite listens on [::1] on macOS), and its client ID in
 * web/.env.local as VITE_SPOTIFY_CLIENT_ID.
 */
import { useSyncExternalStore } from "react";

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined;
export const spotifyConfigured = !!CLIENT_ID;

const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
].join(" ");
const TOKENS = "sonoscope.spotify";
const PENDING = "sonoscope.spotify.pending";
const CHANGED = "sonoscope:spotify";
export const CALLBACK_PATH = "/spotify/callback";
const redirectUri = () => `${location.origin}${CALLBACK_PATH}`;

type Tokens = { access: string; refresh: string; expires: number };

const load = (): Tokens | null => {
  try {
    return JSON.parse(localStorage.getItem(TOKENS) ?? "null");
  } catch {
    return null;
  }
};
const save = (t: Tokens | null) => {
  if (t) localStorage.setItem(TOKENS, JSON.stringify(t));
  else localStorage.removeItem(TOKENS);
  window.dispatchEvent(new Event(CHANGED));
};

/** Whether a Spotify account is connected, for React. */
export function useSpotifySignedIn() {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(CHANGED, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(CHANGED, cb);
        window.removeEventListener("storage", cb);
      };
    },
    () => !!localStorage.getItem(TOKENS),
  );
}

export const disconnectSpotify = () => save(null);

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const random = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/**
 * Sends you to Spotify to sign in, and back to this page after. Spotify only accepts
 * loopback addresses by IP, so on "localhost" it first moves to [::1] (where Vite
 * listens), then carries on there.
 */
export async function connectSpotify() {
  if (!CLIENT_ID) throw new Error("Add VITE_SPOTIFY_CLIENT_ID to web/.env.local.");
  if (location.hostname === "localhost") {
    const url = new URL(location.href);
    url.hostname = "[::1]";
    url.hash = "connect-spotify";
    location.replace(url);
    return;
  }
  const verifier = random(48);
  const challenge = b64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const state = random(16);
  sessionStorage.setItem(
    PENDING,
    JSON.stringify({ verifier, state, back: location.pathname + location.search }),
  );
  location.assign(
    `https://accounts.spotify.com/authorize?${new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: redirectUri(),
      code_challenge_method: "S256",
      code_challenge: challenge,
      scope: SCOPES,
      state,
    })}`,
  );
}

/** After moving off "localhost" to sign in: carries on to Spotify. */
export function resumeSpotifyConnect() {
  if (location.hash !== "#connect-spotify") return;
  history.replaceState(history.state, "", location.pathname + location.search);
  void connectSpotify();
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID ?? "", ...body }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token)
    throw new Error(j.error_description ?? j.error ?? `Spotify: HTTP ${res.status}`);
  save({
    access: j.access_token,
    refresh: j.refresh_token ?? load()?.refresh ?? "",
    expires: Date.now() + (j.expires_in ?? 3600) * 1000,
  });
}

/** The redirect back from Spotify: trades the code for tokens. Returns the page to go back to. */
export async function finishSpotifyConnect(params: URLSearchParams) {
  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? "null") as {
    verifier: string;
    state: string;
    back: string;
  } | null;
  sessionStorage.removeItem(PENDING);
  const error = params.get("error");
  if (error === "access_denied") throw new Error("Spotify sign-in was cancelled.");
  if (error) throw new Error(`Spotify sign-in failed: ${error}`);
  if (!pending || params.get("state") !== pending.state)
    throw new Error("That Spotify sign-in expired. Try again from the song page.");
  await tokenRequest({
    grant_type: "authorization_code",
    code: params.get("code") ?? "",
    redirect_uri: redirectUri(),
    code_verifier: pending.verifier,
  });
  return pending.back || "/search";
}

let refreshing: Promise<void> | null = null;

/** A live access token (refreshed when near expiry), or null when signed out. */
export async function spotifyToken(): Promise<string | null> {
  const t = load();
  if (!t) return null;
  if (Date.now() < t.expires - 60_000) return t.access;
  refreshing ??= tokenRequest({
    grant_type: "refresh_token",
    refresh_token: t.refresh,
  }).finally(() => (refreshing = null));
  try {
    await refreshing;
  } catch {
    save(null); // the refresh token was revoked: sign in again
    return null;
  }
  return load()?.access ?? null;
}

/** The Web API. Throws an Error with a message fit to show. */
async function web<T>(path: string, init?: RequestInit): Promise<T | null> {
  const token = await spotifyToken();
  if (!token) throw new Error("Connect Spotify to play full songs.");
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (res.status === 401) {
    save(null);
    throw new Error("Spotify signed you out. Connect it again.");
  }
  if (!res.ok) {
    const j = await res.json().catch(() => null);
    const reason = j?.error?.reason as string | undefined;
    if (reason === "PREMIUM_REQUIRED")
      throw new Error("Full songs need Spotify Premium.");
    if (reason === "NO_ACTIVE_DEVICE")
      throw new Error("Open Spotify on this computer, then press play again.");
    throw new Error(j?.error?.message ?? `Spotify: HTTP ${res.status}`);
  }
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

// ---------------------------------------------------------------------------------
// Finding the song

export type SpotifyTrack = { uri: string; duration: number; name: string };

type ApiTrack = {
  uri: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
};

/** Lowercase, accents and punctuation off, "(feat. …)", "[Remastered]" and " - Live" dropped. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s[-–]\s.*$/, "")
    .replace(/[([].*?[)\]]/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Words that make it another recording: a remix must find the remix, not the original. */
const VERSIONS = /\b(remix|mix|live|acoustic|instrumental|unplugged|demo|cover|karaoke|sped up|slowed|version)\b/g;
const versionOf = (s: string) =>
  [...s.toLowerCase().matchAll(VERSIONS)].map((m) => m[1]).sort().join(" ");

const found = new Map<string, Promise<SpotifyTrack | null>>();

/** The song on Spotify: same title and artist, nearest in length. null when it isn't there. */
export function findSpotifyTrack(song: {
  title: string;
  artist: string;
  duration: number | null;
}): Promise<SpotifyTrack | null> {
  const key = `${song.artist}|${song.title}`;
  let job = found.get(key);
  if (!job) {
    job = lookUp(song);
    found.set(key, job);
    job.catch(() => found.delete(key)); // a failure is worth another try later
  }
  return job;
}

async function lookUp(song: {
  title: string;
  artist: string;
  duration: number | null;
}): Promise<SpotifyTrack | null> {
  const title = plain(song.title);
  const version = versionOf(song.title);
  const artist = plain(song.artist.split(/,|&| feat\.| x /i)[0]);
  const score = (t: ApiTrack) => {
    const name = plain(t.name);
    const by = t.artists.map((a) => plain(a.name));
    let s = 0;
    if (name === title) s += 4;
    else if (name.includes(title) || title.includes(name)) s += 2;
    if (by.some((a) => a === artist)) s += 3;
    else if (by.some((a) => a.includes(artist) || artist.includes(a))) s += 1.5;
    if (versionOf(t.name) !== version) s -= 4;
    if (song.duration) s -= Math.min(3, Math.abs(t.duration_ms / 1000 - song.duration) / 6);
    return s;
  };
  for (const q of [`track:${title} artist:${artist}`, `${title} ${artist}`]) {
    const r = await web<{ tracks: { items: ApiTrack[] } }>(
      `/search?${new URLSearchParams({ q, type: "track", limit: "10" })}`,
    );
    const best = (r?.tracks.items ?? [])
      .map((t) => ({ t, s: score(t) }))
      .sort((a, b) => b.s - a.s)[0];
    if (best && best.s >= 4)
      return { uri: best.t.uri, duration: best.t.duration_ms / 1000, name: best.t.name };
  }
  return null;
}

// ---------------------------------------------------------------------------------
// Playing it

type SdkState = {
  paused: boolean;
  position: number;
  duration: number;
  track_window: { current_track: { uri: string } | null };
};
type SdkPlayer = {
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  addListener(event: string, cb: (arg: never) => void): void;
};
declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void;
    Spotify?: {
      Player: new (o: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SdkPlayer;
    };
  }
}

let sdk: Promise<void> | null = null;
const loadSdk = () =>
  (sdk ??= new Promise<void>((resolve, reject) => {
    if (window.Spotify) return resolve();
    window.onSpotifyWebPlaybackSDKReady = () => resolve();
    const s = document.createElement("script");
    s.src = "https://sdk.scdn.co/spotify-player.js";
    s.onerror = () => {
      sdk = null;
      reject(new Error("Couldn't load Spotify's player."));
    };
    document.head.appendChild(s);
  }));

/** What Spotify is playing, as last heard; `at` is when (performance.now()). */
export type SpotifyClock = {
  uri: string | null;
  paused: boolean;
  position: number;
  duration: number;
  at: number;
};

/**
 * One Spotify player for the app: in this page (the SDK) or, when that can't start,
 * on your Spotify app. `onChange` hears every state change.
 */
export class SpotifyPlayback {
  clock: SpotifyClock = { uri: null, paused: true, position: 0, duration: 0, at: 0 };
  /** "page": playing in this tab; "app": on your Spotify app. */
  where: "page" | "app" | null = null;
  private player: SdkPlayer | null = null;
  private device: Promise<string | null> | null = null;
  private poll = 0;
  private onChange: () => void;
  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  /** Where it is now (s), moving on from the last state while it plays. */
  now() {
    const c = this.clock;
    const t = c.paused ? c.position : c.position + (performance.now() - c.at) / 1000;
    return Math.min(t, c.duration || t);
  }

  private set(c: Partial<SpotifyClock>) {
    this.clock = { ...this.clock, ...c, at: performance.now() };
    this.onChange();
  }

  /** This page's player, or null when the SDK doesn't come up within 8 s. */
  private pageDevice() {
    return (this.device ??= (async () => {
      try {
        await loadSdk();
      } catch {
        return null;
      }
      const Player = window.Spotify!.Player;
      const player = new Player({
        name: "Sonoscope",
        getOAuthToken: (cb) => void spotifyToken().then((t) => t && cb(t)),
        volume: 0.8,
      });
      this.player = player;
      player.addListener("player_state_changed", (s: SdkState | null) => {
        if (!s || this.where !== "page") return;
        this.set({
          uri: s.track_window.current_track?.uri ?? null,
          paused: s.paused,
          position: s.position / 1000,
          duration: s.duration / 1000,
        });
      });
      const id = await new Promise<string | null>((resolve) => {
        const give = (v: string | null) => {
          clearTimeout(timer);
          resolve(v);
        };
        const timer = setTimeout(() => give(null), 8000);
        player.addListener("ready", ({ device_id }: { device_id: string }) => give(device_id));
        for (const e of ["initialization_error", "authentication_error", "account_error"])
          player.addListener(e, () => give(null));
        void player.connect().then((ok) => !ok && give(null));
      });
      if (!id) {
        player.disconnect();
        this.player = null;
      }
      return id;
    })());
  }

  /** Plays `uri` from `at` seconds. */
  async play(uri: string, at = 0) {
    void this.player?.activateElement(); // browsers want a click before sound
    const id = await this.pageDevice();
    const body = JSON.stringify({ uris: [uri], position_ms: Math.round(at * 1000) });
    if (id) {
      this.where = "page";
      await web(`/me/player/play?device_id=${id}`, { method: "PUT", body });
    } else {
      this.where = "app";
      await web("/me/player/play", { method: "PUT", body });
    }
    this.set({ uri, paused: false, position: at });
    if (this.where === "app") this.follow();
  }

  async resume() {
    if (this.where === "page" && this.player) await this.player.resume();
    else await web("/me/player/play", { method: "PUT" });
    this.set({ paused: false, position: this.now() });
    if (this.where === "app") this.follow();
  }

  async pause() {
    if (this.clock.paused) return;
    this.set({ paused: true, position: this.now() });
    clearInterval(this.poll);
    if (this.where === "page" && this.player) await this.player.pause();
    else await web("/me/player/pause", { method: "PUT" }).catch(() => {});
  }

  /** On your Spotify app: asks where it is every second (the page can't hear it). */
  private follow() {
    clearInterval(this.poll);
    const tick = async () => {
      const s = await web<{
        is_playing: boolean;
        progress_ms: number;
        item: { uri: string; duration_ms: number } | null;
      }>("/me/player").catch(() => null);
      if (!s || this.where !== "app") return;
      this.set({
        uri: s.item?.uri ?? null,
        paused: !s.is_playing,
        position: s.progress_ms / 1000,
        duration: (s.item?.duration_ms ?? 0) / 1000,
      });
      if (!s.is_playing) clearInterval(this.poll);
    };
    this.poll = window.setInterval(tick, 1000);
    void tick();
  }

  destroy() {
    clearInterval(this.poll);
    this.player?.disconnect();
  }
}
