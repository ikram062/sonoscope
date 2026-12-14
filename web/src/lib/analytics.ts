/**
 * Product analytics, sent to PostHog's capture API with plain fetch (no SDK).
 * Off unless VITE_POSTHOG_KEY is set: nothing leaves the browser without it.
 *
 *   VITE_POSTHOG_KEY=phc_…                     the project's public API key
 *   VITE_POSTHOG_HOST=https://eu.i.posthog.com  optional; default https://us.i.posthog.com
 *
 * Visitors get a random id kept in localStorage; signing in links it to the account
 * (identify), so a free analysis and the sign-up after it read as one person.
 * No audio, file names or emails are sent: only event names and small properties.
 */

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = ((import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? "https://us.i.posthog.com").replace(/\/$/, "");
const ID_KEY = "sonoscope:visitor";

export type AnalyticsEvent =
  | "$pageview"
  | "analysis_started"
  | "analysis_completed"
  | "analysis_failed"
  | "trial_started"
  | "trial_blocked"
  | "loop_played"
  | "loop_saved"
  | "signup_prompted"
  | "signed_up"
  | "signed_in"
  | "plan_change_started"
  | "stems_started"
  | "bpm_key_used"
  | "song_picked"
  | "song_preview_played"
  | "lyrics_shown"
  | "open_in_spotify"
  | "demo_opened"
  | "midi_exported"
  | "loop_dragged"
  | "loop_sent_to_folder"
  | "batch_started"
  | "pack_downloaded"
  | "credits_bought"
  | "blend_started";

type Props = Record<string, string | number | boolean | null | undefined>;

function randomId() {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

let distinctId: string | null = null;
function visitorId() {
  if (distinctId) return distinctId;
  try {
    distinctId = localStorage.getItem(ID_KEY);
    if (!distinctId) localStorage.setItem(ID_KEY, (distinctId = randomId()));
  } catch {
    distinctId ??= randomId();
  }
  return distinctId;
}

function send(body: object) {
  if (!KEY) return;
  const payload = JSON.stringify({ api_key: KEY, ...body });
  // sendBeacon survives the page closing; fetch with keepalive where it is missing.
  const url = `${HOST}/i/v0/e/`;
  if (navigator.sendBeacon?.(url, new Blob([payload], { type: "text/plain" }))) return;
  void fetch(url, { method: "POST", body: payload, keepalive: true }).catch(() => undefined);
}

/** Records one event. Does nothing without VITE_POSTHOG_KEY. */
export function track(event: AnalyticsEvent, properties: Props = {}) {
  if (!KEY) return;
  send({
    event,
    distinct_id: visitorId(),
    timestamp: new Date().toISOString(),
    properties: {
      ...properties,
      $current_url: location.href,
      $pathname: location.pathname,
      $referrer: document.referrer || undefined,
      $screen_width: window.innerWidth,
      $lib: "sonoscope-web",
    },
  });
}

/** Links this browser's visitor id to the account, after signing up or in. */
export function identify(userId: string, properties: Props = {}) {
  if (!KEY) return;
  const anon = visitorId();
  if (anon !== userId) {
    send({
      event: "$identify",
      distinct_id: userId,
      properties: { $anon_distinct_id: anon, $set: properties },
    });
  }
  distinctId = userId;
  try {
    localStorage.setItem(ID_KEY, userId);
  } catch {
    /* the id lasts until reload */
  }
}

/** After signing out: a fresh visitor id, so the next person on this browser is someone new. */
export function resetIdentity() {
  distinctId = randomId();
  try {
    localStorage.setItem(ID_KEY, distinctId);
  } catch {
    /* ignore */
  }
}
