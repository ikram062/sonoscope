import type { ReactNode } from "react";
import { motion } from "motion/react";
import { Check, Coins, LoaderCircle, Minus } from "lucide-react";
import {
  PLAN_NAME,
  formatPrice,
  type CreditPack,
  type Interval,
  type Plan,
  type PlanId,
} from "../lib/billing-api";
import { PLAN_STYLE, planLines } from "../lib/plans";
import { fadeUp, stagger } from "../lib/motion";
import { btn } from "../lib/styles";

export type CardAction = {
  label: string;
  onClick?: () => void;
  /** Greys the button out: the current plan, or a move already scheduled. */
  disabled?: boolean;
  busy?: boolean;
  /** A line under the button: what happens if it's clicked (shown while confirming). */
  note?: ReactNode;
  emphasis?: boolean;
};

function PlanCard({ plan, currency, action, current, featured, interval }: {
  plan: Plan;
  currency: string;
  action: CardAction;
  current: boolean;
  featured: boolean;
  interval: Interval;
}) {
  const yearly = interval === "year" && plan.price > 0;
  const style = PLAN_STYLE[plan.id];
  const Icon = style.icon;
  return (
    <motion.div
      variants={fadeUp}
      className={`glass relative flex flex-col rounded-2xl p-7 ${current ? "ring-1 ring-white/25" : ""}`}
      style={featured ? { boxShadow: `inset 0 1px 0 0 ${style.color}55, 0 30px 80px -40px ${style.color}55` } : undefined}
    >
      {featured && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-8 -top-px h-px"
          style={{ background: `linear-gradient(90deg, transparent, ${style.color}, transparent)` }}
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <span
            className="grid size-8 place-items-center rounded-lg"
            style={{ background: `${style.color}1f`, color: style.color }}
          >
            <Icon size={16} />
          </span>
          <span className="text-lg font-medium tracking-[-.02em]">{plan.name}</span>
        </span>
        {current ? (
          <span className="rounded-md border border-white/[.14] px-2 py-0.5 text-xs text-paper/75">Your plan</span>
        ) : featured ? (
          <span className="rounded-md px-2 py-0.5 text-xs" style={{ background: `${style.color}1f`, color: style.color }}>
            Everything, unlimited
          </span>
        ) : null}
      </div>
      <p className="mt-3 min-h-12 text-sm leading-6 text-paper/55">{plan.tagline}</p>

      <p className="mt-6 flex items-baseline gap-1.5">
        <span className="text-5xl font-medium tracking-[-.045em]">
          {formatPrice(yearly ? Math.round(plan.annualPrice / 12) : plan.price, currency)}
        </span>
        <span className="text-sm text-paper/45">{plan.price ? "/ month" : "forever"}</span>
      </p>
      {/* Always a line here, so prices sit level across the cards. */}
      <p className="mt-1.5 h-5 text-xs text-paper/45">
        {yearly && (
          <>
            {formatPrice(plan.annualPrice, currency)} billed yearly
            <span className="ml-1.5" style={{ color: style.color }}>
              {formatPrice(plan.price * 12 - plan.annualPrice, currency)} off
            </span>
          </>
        )}
      </p>

      <button
        type="button"
        onClick={action.onClick}
        disabled={action.disabled || action.busy}
        className={`${action.emphasis ? btn.primary : btn.secondary} mt-4 w-full ${action.disabled ? "disabled:opacity-60" : ""}`}
      >
        {action.busy && <LoaderCircle size={15} className="animate-spin" />}
        {action.label}
      </button>
      {/* Fixed height, so a confirm note never pushes this card's list out of line with the others. */}
      <div className="flex h-12 items-center justify-center">
        {action.note && <p className="text-center text-xs leading-5 text-paper/50">{action.note}</p>}
      </div>

      <ul className="space-y-3 border-t border-white/[.07] pt-6 text-sm">
        {planLines(plan).map(({ text, included }) => (
          <li key={text} className={`flex gap-3 ${included ? "text-paper/80" : "text-paper/30"}`}>
            {included ? (
              <Check size={15} className="mt-[3px] shrink-0" style={{ color: style.color }} />
            ) : (
              <Minus size={15} className="mt-[3px] shrink-0" />
            )}
            <span>
              {text}
              {!included && <span className="sr-only"> (not included)</span>}
            </span>
          </li>
        ))}
      </ul>
    </motion.div>
  );
}

/** The three plans side by side. `actionFor` decides each card's button. */
export function PlanCards({ plans, currency, current, actionFor, reveal, interval = "month" }: {
  plans: Plan[];
  currency: string;
  current: PlanId | null;
  actionFor: (plan: Plan) => CardAction;
  /** Animate in when scrolled into view (the home page), instead of with the page. */
  reveal?: boolean;
  /** Prices per month, or per year (shown as a month's share). */
  interval?: Interval;
}) {
  return (
    <motion.div
      {...(reveal ? { initial: "hidden", whileInView: "show", viewport: { once: true, amount: 0.2 } } : {})}
      variants={stagger(0.07)}
      className="grid gap-5 lg:grid-cols-3"
    >
      {plans.map((p) => (
        <PlanCard
          key={p.id}
          plan={p}
          currency={currency}
          action={actionFor(p)}
          current={current === p.id}
          featured={p.id === "PRODUCER"}
          interval={interval}
        />
      ))}
    </motion.div>
  );
}

/** Monthly or yearly prices, with what a year saves. */
export function IntervalSwitch({ value, onChange }: { value: Interval; onChange: (v: Interval) => void }) {
  return (
    <div role="radiogroup" aria-label="Billing" className="inline-flex rounded-full border border-white/[.1] bg-white/[.03] p-1">
      {(["month", "year"] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className="relative h-8 rounded-full px-4 text-sm transition-colors"
        >
          {value === v && (
            <motion.span
              layoutId="interval-pill"
              className="absolute inset-0 rounded-full bg-paper"
              transition={{ type: "spring", stiffness: 500, damping: 38 }}
            />
          )}
          <span className={`relative ${value === v ? "text-ink" : "text-paper/60 hover:text-paper"}`}>
            {v === "month" ? "Monthly" : "Yearly"}
            {v === "year" && <span className={`ml-1.5 text-xs ${value === v ? "text-ink/60" : "text-mint"}`}>2 months free</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * Credit packs: sample finds bought once, for digging in bursts. `onBuy` decides
 * what each button does (sign up first, or buy); `busy` is the pack being bought.
 */
export function CreditPacks({ packs, currency, onBuy, busy, className = "" }: {
  packs: CreditPack[];
  currency: string;
  onBuy: (pack: CreditPack) => void;
  busy?: string | null;
  className?: string;
}) {
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${className}`}>
      {packs.map((p) => (
        <div key={p.id} className="glass flex items-center gap-4 rounded-2xl px-5 py-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-peach/10 text-peach">
            <Coins size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium text-paper">
              {p.credits} sample finds <span className="font-normal text-paper/45">· {p.name}</span>
            </p>
            <p className="text-sm text-paper/50">
              {formatPrice(p.price, currency)} once · {formatPrice(Math.round(p.price / p.credits), currency)} a song
            </p>
          </div>
          <button
            type="button"
            onClick={() => onBuy(p)}
            disabled={!!busy}
            aria-label={`Buy ${p.credits} sample finds for ${formatPrice(p.price, currency)}`}
            className={`${btn.secondary} h-10 shrink-0 px-4`}
          >
            {busy === p.id && <LoaderCircle size={15} className="animate-spin" />}
            Buy
          </button>
        </div>
      ))}
    </div>
  );
}

/** A small "Music Lover" tag in the plan's colour. */
export function PlanTag({ plan, className = "" }: { plan: PlanId; className?: string }) {
  const s = PLAN_STYLE[plan];
  const Icon = s.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs ${className}`}
      style={{ background: `${s.color}17`, color: s.color }}
    >
      <Icon size={12} />
      {PLAN_NAME[plan]}
    </span>
  );
}

/** Where the cards will be, while the plans load. */
export function PlanCardsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass h-[540px] animate-pulse rounded-2xl" />
      ))}
    </div>
  );
}
