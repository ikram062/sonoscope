/** How plans look and read in the app (the plans themselves come from the server). */

import { AudioWaveform, Disc3, Headphones } from "lucide-react";
import type { Plan, PlanId } from "./billing-api";

/** Each plan's mark and colour, used wherever a plan is named. */
export const PLAN_STYLE: Record<PlanId, { icon: typeof Disc3; color: string; text: string }> = {
  FREE: { icon: Disc3, color: "#9fb4ff", text: "text-iris" },
  MUSIC_LOVER: { icon: Headphones, color: "#e6a8ff", text: "text-orchid" },
  PRODUCER: { icon: AudioWaveform, color: "#8ef0c9", text: "text-mint" },
};

/** What a plan includes, as the pricing cards list it. */
export function planLines(p: Plan): { text: string; included: boolean }[] {
  const { limits: l, features: f } = p;
  const separations =
    l.separations === null ? "Unlimited stem separations" : `${l.separations} stem separations a month`;
  return [
    { text: l.analyses === null ? "Unlimited sample finds" : `${l.analyses} sample finds a month`, included: true },
    {
      text: `${separations}, ${l.separationSeconds === null ? "whole songs" : `clips up to ${l.separationSeconds} s`}`,
      included: true,
    },
    { text: l.savedLoops === null ? "Unlimited library" : `Keep up to ${l.savedLoops} loops in your library`, included: true },
    {
      text: f.songStory ? "Each song's story, credits and sample history" : "Song basics: artwork, album and year",
      included: true,
    },
    { text: "Re-pick the loop for another genre", included: f.rescore },
    { text: "Saved loops keep their six stems, to remix later", included: f.savedStems },
    { text: "Batch mode: a whole album in, a pack of loops out", included: f.batch },
  ];
}

/** What every plan gets, under the cards. */
export const EVERY_PLAN = [
  "Genre detection",
  "Key, tempo and bars",
  "Metronome on the real beat",
  "A/B against the original",
  "Why the AI picked the loop",
  "WAV downloads",
  "Drag loops into your DAW",
];
