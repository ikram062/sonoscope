import type { Plan } from '@prisma/client'

// The subscription plans: what each costs and allows. The server enforces these
// limits; the web app's pricing page and account page render this same list
// (GET /api/billing/plans), so change a price or a limit here and nowhere else.
//
// Prices are what Stripe charges: the first checkout creates a Stripe price for
// each paid plan from these numbers (see billing.services.ts). Change a price
// later by also bumping its lookup key, so a new Stripe price is made.

export type Limits = {
  /** AI Sample Finder runs per calendar month; null = no limit. */
  analyses: number | null
  /** Stem Separator runs per calendar month; null = no limit. */
  separations: number | null
  /** Loops kept in the library at once; null = no limit. */
  savedLoops: number | null
  /** Longest stem separation, in seconds; null = whole songs. */
  separationSeconds: number | null
}

export type Features = {
  /** The song's story, credits and sample history (Genius / Wikipedia); else only the basics. */
  songStory: boolean
  /** Ask the AI to pick the loop again for another genre. */
  rescore: boolean
  /** Saved loops keep their six stems, so they can be remixed from the library. */
  savedStems: boolean
}

export type PlanInfo = {
  id: Plan
  name: string
  tagline: string
  /** Monthly price in the currency's smallest unit (cents). */
  price: number
  /** Stripe price lookup key; null for the free plan. */
  lookupKey: string | null
  limits: Limits
  features: Features
}

export const CURRENCY = 'usd'

export const PLANS: Record<Plan, PlanInfo> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'Try Sonoscope on a few songs a month.',
    price: 0,
    lookupKey: null,
    limits: { analyses: 5, separations: 5, savedLoops: 10, separationSeconds: 60 },
    features: { songStory: false, rescore: false, savedStems: false },
  },
  MUSIC_LOVER: {
    id: 'MUSIC_LOVER',
    name: 'Music Lover',
    tagline: 'For listeners who want to know how their favourite songs are made.',
    price: 499,
    lookupKey: 'sonoscope_music_lover_monthly_v1',
    limits: { analyses: 40, separations: 40, savedLoops: 100, separationSeconds: null },
    features: { songStory: true, rescore: true, savedStems: false },
  },
  PRODUCER: {
    id: 'PRODUCER',
    name: 'Producer',
    tagline: 'For beatmakers who dig for samples every day.',
    price: 1299,
    lookupKey: 'sonoscope_producer_monthly_v1',
    limits: { analyses: null, separations: null, savedLoops: null, separationSeconds: null },
    features: { songStory: true, rescore: true, savedStems: true },
  },
}

export const PLAN_ORDER: Plan[] = ['FREE', 'MUSIC_LOVER', 'PRODUCER']

export const planInfo = (plan: Plan | null | undefined) => PLANS[plan ?? 'FREE']
