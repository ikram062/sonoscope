import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight, FlaskConical, KeyRound } from "lucide-react";
import { Footer } from "../../components/shell";
import { Eyebrow, Serif, Toast } from "../../components/ui";
import { CreditPacks, IntervalSwitch, PlanCards, PlanCardsSkeleton, PlanTag } from "../../components/plans";
import { EVERY_PLAN } from "../../lib/plans";
import { loadPlans, type Catalogue, type Interval, type PlanId } from "../../lib/billing-api";
import { useBuyCredits, usePlanChange } from "../../lib/use-plan-change";
import { fadeUp, stagger } from "../../lib/motion";
import { btn } from "../../lib/styles";

function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}

const FAQ: [string, string][] = [
  [
    "What counts as a sample find?",
    "One song through the AI Sample Finder: separated, measured and given its loop. Analyses that fail or that you cancel don't count, and neither does re-picking the loop for another genre.",
  ],
  [
    "When do my allowances come back?",
    "On the 1st of every month. Unused finds and separations don't carry over.",
  ],
  [
    "What happens to my loops if I move to a smaller plan?",
    "They all stay, stems included. You just can't save new ones while your library is over the plan's limit.",
  ],
  [
    "What are credit packs?",
    "Sample finds you buy once, for when you dig in bursts. They're used only after your month's allowance runs out, and they never expire.",
  ],
  [
    "Monthly or yearly?",
    "Yearly costs ten months, so two are free. You can switch either way from this page; the time you've paid for is credited.",
  ],
  [
    "Can I cancel?",
    "Any time, from your account. You keep the plan until the end of the month you paid for, then move to Free.",
  ],
];

export default function PricingPage() {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useToast();
  const [interval, setBillEvery] = useState<Interval>("month");
  const { actionFor: planAction, billing, current } = usePlanChange(setToast, interval);
  const paused = catalogue?.mode === "off";
  // Payments off: signed out, paid plans aren't on offer either (Free still signs up).
  const actionFor: typeof planAction = (p) =>
    paused && !billing && p.price > 0 ? { label: "Invite only", disabled: true } : planAction(p);
  const { buy, busy: buying } = useBuyCredits(setToast);
  // Signed in on a yearly plan: open on yearly prices.
  const [shownInterval, setShownInterval] = useState(false);
  if (!shownInterval && billing) {
    setShownInterval(true);
    if (billing.interval === "year") setBillEvery("year");
  }
  const [params, setParams] = useSearchParams();
  const wanted = params.get("plan") as PlanId | null;

  useEffect(() => {
    loadPlans()
      .then(setCatalogue)
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  // Back from Stripe without paying.
  useEffect(() => {
    if (params.get("checkout") !== "cancelled") return;
    setToast("Checkout cancelled. You weren't charged.");
    setParams((p) => {
      p.delete("checkout");
      return p;
    }, { replace: true });
  }, [params, setParams, setToast]);

  const wantedPlan = wanted && wanted !== current ? catalogue?.plans.find((p) => p.id === wanted) : null;

  return (
    <>
      <section className="container-page pb-20 pt-12 sm:pt-16">
        <motion.div variants={stagger(0.06)} className="mx-auto max-w-2xl text-center">
          <motion.div variants={fadeUp} className="flex justify-center">
            <Eyebrow>Plans</Eyebrow>
          </motion.div>
          <motion.h1
            variants={fadeUp}
            className="mt-4 text-4xl font-medium leading-[1.05] tracking-[-.045em] sm:text-6xl"
          >
            Dig deeper, <Serif>every month.</Serif>
          </motion.h1>
          <motion.p variants={fadeUp} className="mx-auto mt-5 max-w-xl text-paper/55">
            Start free. Move up when Sonoscope becomes part of how you listen or make music, and back down whenever
            you like.
          </motion.p>
          {billing && current && (
            <motion.p variants={fadeUp} className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm text-paper/55">
              You're on <PlanTag plan={current} />
              <Link to="/account/plan" className="inline-flex items-center gap-1 text-paper/70 hover:text-paper">
                See your usage <ArrowRight size={13} />
              </Link>
            </motion.p>
          )}
        </motion.div>

        {paused && (
          <motion.div
            variants={fadeUp}
            className="mx-auto mt-8 flex max-w-2xl items-start gap-3 rounded-xl border border-orchid/25 bg-orchid/[.07] px-4 py-3 text-sm text-paper/70"
          >
            <KeyRound size={16} className="mt-0.5 shrink-0 text-orchid" />
            <span>
              <span className="text-orchid">Paid plans are invite-only for now.</span> Sonoscope isn't taking payments
              yet. Everyone gets the Free plan; if we gave you a tester account, sign in with it to use its plan.
            </span>
          </motion.div>
        )}

        {catalogue?.mode === "test" && (
          <motion.div
            variants={fadeUp}
            className="mx-auto mt-8 flex max-w-2xl items-start gap-3 rounded-xl border border-peach/20 bg-peach/[.06] px-4 py-3 text-sm text-paper/70"
          >
            <FlaskConical size={16} className="mt-0.5 shrink-0 text-peach" />
            <span>
              <span className="text-peach">Test mode.</span> Payments aren't connected on this server, so changing plan
              is instant and free. Add a Stripe key to take real payments.
            </span>
          </motion.div>
        )}

        {wantedPlan && (
          <motion.p variants={fadeUp} className="mt-8 text-center text-sm text-paper/60">
            You're signed in. Pick <span className="text-paper">{wantedPlan.name}</span> below to continue.
          </motion.p>
        )}

        <motion.div variants={fadeUp} className="mt-10 flex justify-center">
          <IntervalSwitch value={interval} onChange={setBillEvery} />
        </motion.div>

        <div className="mt-6">
          {catalogue ? (
            <PlanCards
              plans={catalogue.plans}
              currency={catalogue.currency}
              current={current}
              actionFor={actionFor}
              interval={interval}
            />
          ) : loadError ? (
            <div className="glass rounded-2xl px-6 py-12 text-center">
              <p className="text-paper/75">Couldn't load the plans.</p>
              <p className="mt-1 text-sm text-paper/45">{loadError}</p>
            </div>
          ) : (
            <PlanCardsSkeleton />
          )}
        </div>

        <motion.div variants={fadeUp} className="mt-8 flex flex-wrap items-center justify-center gap-2">
          <span className="label-mono mr-2">Every plan</span>
          {EVERY_PLAN.map((f) => (
            <span key={f} className="rounded-lg border border-white/[.08] bg-white/[.02] px-3 py-1.5 text-xs text-paper/65">
              {f}
            </span>
          ))}
        </motion.div>

        {catalogue && !paused && catalogue.packs.length > 0 && (
          <motion.div variants={fadeUp} id="credits" className="mx-auto mt-20 max-w-4xl scroll-mt-24">
            <h2 className="text-2xl font-medium tracking-[-.03em]">
              Digging in bursts? <Serif>Buy finds once.</Serif>
            </h2>
            <p className="mt-2 max-w-xl text-sm text-paper/55">
              Credit packs top up any plan. They're used only after your month's sample finds run out, and they never
              expire.
              {billing && billing.credits > 0 && (
                <span className="text-paper/75"> You have {billing.credits} left.</span>
              )}
            </p>
            <CreditPacks
              packs={catalogue.packs}
              currency={catalogue.currency}
              onBuy={(p) => void buy(p)}
              busy={buying}
              className="mt-6"
            />
          </motion.div>
        )}

        <motion.div variants={stagger(0.05)} className="mx-auto mt-24 max-w-4xl">
          <motion.h2 variants={fadeUp} className="text-2xl font-medium tracking-[-.03em]">
            Questions
          </motion.h2>
          <dl className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {FAQ.map(([q, a]) => (
              <motion.div key={q} variants={fadeUp}>
                <dt className="text-sm font-medium text-paper/90">{q}</dt>
                <dd className="mt-2 text-sm leading-6 text-paper/55">{a}</dd>
              </motion.div>
            ))}
          </dl>
          {!current && (
            <motion.div variants={fadeUp} className="mt-12">
              <Link to="/sign-up" className={`${btn.secondary} h-11`}>
                Create a free account <ArrowRight size={15} />
              </Link>
            </motion.div>
          )}
        </motion.div>
      </section>
      <Toast message={toast} />
      <Footer />
    </>
  );
}
