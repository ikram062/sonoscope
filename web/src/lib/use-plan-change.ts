import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "./auth-context";
import { PLAN_NAME, changePlan, planRank, useBilling, type Plan, type PlanId } from "./billing-api";
import type { CardAction } from "../components/plans";

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", day: "numeric" });

/**
 * What each plan card's button says and does for the signed-in user: start,
 * upgrade, switch, keep. Changes that don't go through Stripe Checkout (which is
 * its own confirmation) take a second click, with a line saying what happens.
 */
export function usePlanChange(say: (message: string) => void) {
  const { status } = useAuth();
  const navigate = useNavigate();
  const { billing } = useBilling();
  const [confirming, setConfirming] = useState<PlanId | null>(null);
  const [busy, setBusy] = useState<PlanId | null>(null);
  const signedIn = status === "signed-in";

  // An unanswered "Confirm" goes back to normal after a while.
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(null), 8000);
    return () => clearTimeout(t);
  }, [confirming]);

  const run = async (p: Plan) => {
    if (!billing) return;
    setBusy(p.id);
    try {
      const url = await changePlan(p.id);
      if (url) {
        window.location.assign(url); // Stripe Checkout; it brings the user back to /account/plan
        return;
      }
      setConfirming(null);
      say(
        p.id === "FREE" && billing.mode === "stripe" && billing.renewsAt
          ? `${PLAN_NAME[billing.plan]} ends on ${longDate(billing.renewsAt)}. Your loops stay.`
          : p.id === billing.plan
            ? `You're keeping ${p.name}.`
            : `You're on ${p.name} now.`,
      );
    } catch (e) {
      say((e as Error).message);
    }
    setBusy(null);
  };

  const note = (p: Plan, up: boolean) => {
    if (!billing) return null;
    const ends = billing.renewsAt ? longDate(billing.renewsAt) : "the end of the period";
    if (billing.mode === "test")
      return p.id === "FREE" ? "Test mode: switches now. Your saved loops stay." : "Test mode: switches now, no payment.";
    if (p.id === "FREE") return `You keep ${PLAN_NAME[billing.plan]} until ${ends}, then move to Free. Your loops stay.`;
    return up
      ? "Your card is charged the difference for the rest of this billing period."
      : "Switches now. The unused part of this period comes off your next bill.";
  };

  const actionFor = (p: Plan): CardAction => {
    if (!signedIn)
      return p.id === "FREE"
        ? { label: "Start free", onClick: () => navigate("/sign-up") }
        : {
            label: `Get ${p.name}`,
            emphasis: p.id === "PRODUCER",
            onClick: () => navigate("/sign-up", { state: { from: `/pricing?plan=${p.id}` } }),
          };
    if (!billing) return { label: "Loading…", disabled: true };

    const current = billing.plan;
    const ends = billing.renewsAt ? longDate(billing.renewsAt) : null;
    if (p.id === current) {
      if (!billing.cancelling) return { label: "Your plan", disabled: true };
      return {
        label: `Keep ${p.name}`,
        emphasis: true,
        busy: busy === p.id,
        onClick: () => void run(p),
        note: ends ? `It ends on ${ends} unless you keep it.` : null,
      };
    }
    if (p.id === "FREE" && billing.cancelling) return { label: ends ? `Moving here on ${ends}` : "Moving here", disabled: true };
    if (billing.mode === "off" && p.price > 0)
      return { label: `Get ${p.name}`, disabled: true, note: "Payments aren't set up on this server yet." };

    const up = planRank(p.id) > planRank(current);
    const label = up ? `Upgrade to ${p.name}` : `Switch to ${p.name}`;
    // A first paid plan goes to Stripe Checkout, which asks for confirmation itself.
    const needsConfirm = billing.mode === "test" || current !== "FREE";
    if (needsConfirm && confirming === p.id)
      return {
        label: up ? "Confirm upgrade" : "Confirm switch",
        emphasis: true,
        busy: busy === p.id,
        onClick: () => void run(p),
        note: note(p, up),
      };
    return {
      label,
      emphasis: up,
      busy: busy === p.id,
      disabled: busy !== null && busy !== p.id,
      onClick: needsConfirm ? () => setConfirming(p.id) : () => void run(p),
    };
  };

  return { actionFor, billing, signedIn, current: signedIn ? (billing?.plan ?? null) : null };
}
