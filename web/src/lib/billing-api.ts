/** Plans and the signed-in user's subscription (server/src/routes/billing.routes.ts). */

import { useEffect, useSyncExternalStore } from "react";
import { api, session } from "./api";
import { track } from "./analytics";

export type PlanId = "FREE" | "MUSIC_LOVER" | "PRODUCER";
export type BillingMode = "stripe" | "test" | "off";

export type Limits = {
  analyses: number | null;
  separations: number | null;
  savedLoops: number | null;
  /** Longest stem separation in seconds; null = whole songs. */
  separationSeconds: number | null;
};
export type Features = { songStory: boolean; rescore: boolean; savedStems: boolean; batch: boolean };
/** How often a paid plan bills. */
export type Interval = "month" | "year";

export type Plan = {
  id: PlanId;
  name: string;
  tagline: string;
  /** Monthly, in cents. */
  price: number;
  /** Yearly, in cents (two months free). */
  annualPrice: number;
  limits: Limits;
  features: Features;
};

/** Sample finds bought once, used after the month's run out; they don't expire. */
export type CreditPack = { id: string; name: string; credits: number; price: number };

export type Catalogue = { mode: BillingMode; currency: string; plans: Plan[]; packs: CreditPack[] };

export type Meter = { used: number; limit: number | null };
export type Billing = {
  mode: BillingMode;
  plan: PlanId;
  /** Stripe's subscription status, or "test". */
  status: string | null;
  /** End of the paid period (ISO). */
  renewsAt: string | null;
  /** The plan ends at renewsAt instead of renewing. */
  cancelling: boolean;
  /** How the paid plan bills; null on Free. */
  interval: Interval | null;
  /** Bought sample finds left. */
  credits: number;
  /** Has a Stripe customer: the billing portal can open. */
  canManage: boolean;
  /** When this month's allowances come back (ISO). */
  resetsAt: string;
  usage: { analyses: Meter; separations: Meter; savedLoops: Meter };
  /** What the current plan allows. */
  limits: Limits;
  features: Features;
};

export const PLAN_IDS: PlanId[] = ["FREE", "MUSIC_LOVER", "PRODUCER"];
export const PLAN_NAME: Record<PlanId, string> = { FREE: "Free", MUSIC_LOVER: "Music Lover", PRODUCER: "Producer" };
export const planRank = (p: PlanId) => PLAN_IDS.indexOf(p);

export function formatPrice(cents: number, currency = "usd") {
  if (cents === 0) return "$0";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
}

export const getPlans = () => api<Catalogue>("/billing/plans", { auth: false });
const fetchBilling = () => api<Billing>("/billing");

/** Change plan: resolves to a Stripe Checkout URL to go to, or null when it's done. */
export async function changePlan(plan: PlanId, interval: Interval = "month") {
  track("plan_change_started", { plan, interval, from: state.billing?.plan ?? null });
  const r = await api<{ url: string | null; billing: Billing | null }>("/billing/change", {
    method: "POST",
    body: { plan, interval },
  });
  if (r.billing) store.set(r.billing);
  return r.url;
}

/** Buy a credit pack: a Stripe Checkout URL to go to, or null when they're added. */
export async function buyCredits(pack: string) {
  track("credits_bought", { pack });
  const r = await api<{ url: string | null; billing: Billing | null }>("/billing/credits", {
    method: "POST",
    body: { pack },
  });
  if (r.billing) store.set(r.billing);
  return r.url;
}

/** What a plan costs at an interval, in cents: the month's price, or the year's. */
export const priceAt = (p: Plan, interval: Interval) => (interval === "year" ? p.annualPrice : p.price);

/** Back from Stripe Checkout: apply the subscription without waiting for the webhook. */
export async function confirmCheckout(sessionId: string) {
  store.set(await api<Billing>("/billing/confirm", { method: "POST", body: { session: sessionId } }));
}

export async function openPortal() {
  const { url } = await api<{ url: string }>("/billing/portal", { method: "POST" });
  window.location.assign(url);
}

/* ---------- shared state: one fetch for every component that shows the plan ---------- */

type State = { billing: Billing | null; loading: boolean; error: string | null };
let state: State = { billing: null, loading: false, error: null };
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;

const store = {
  get: () => state,
  set(billing: Billing | null) {
    state = { billing, loading: false, error: null };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** Fetch the user's plan and usage again (after an analysis, a save, a plan change…). */
export function refreshBilling() {
  if (!session.get()) return Promise.resolve();
  inflight ??= fetchBilling()
    .then((b) => store.set(b))
    .catch((e: Error) => {
      state = { ...state, loading: false, error: e.message };
      listeners.forEach((l) => l());
    })
    .finally(() => {
      inflight = null;
    });
  if (!state.billing) {
    state = { ...state, loading: true };
    listeners.forEach((l) => l());
  }
  return inflight;
}

// Signing out forgets the plan; signing in fetches it. (A token refresh is neither.)
let signedIn = !!session.get();
session.subscribe((tokens) => {
  if (!tokens) store.set(null);
  else if (!signedIn) void refreshBilling();
  signedIn = !!tokens;
});

/** The signed-in user's plan and this month's usage; fetched once, shared. */
export function useBilling() {
  const s = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => {
    if (!state.billing && !inflight && session.get()) void refreshBilling();
  }, []);
  return { ...s, refresh: refreshBilling };
}

/** The plan catalogue, fetched once per page load. */
let catalogue: Promise<Catalogue> | null = null;
export function loadPlans() {
  catalogue ??= getPlans().catch((e) => {
    catalogue = null;
    throw e;
  });
  return catalogue;
}

/** "3 of 5 left", "Unlimited". */
export function remaining(m: Meter) {
  return m.limit === null ? null : Math.max(0, m.limit - m.used);
}
