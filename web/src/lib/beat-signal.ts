/**
 * What the music is doing this frame, written by the page's own frame loop.
 * kick: the eased beat (0–1). raw: the beat before easing, for spotting hits.
 * low, mid, high: band levels (0–1). on: the preview is playing.
 */
export type BeatSignal = {
  kick: number;
  raw: number;
  low: number;
  mid: number;
  high: number;
  on: boolean;
};

export const quietSignal = (): BeatSignal => ({
  kick: 0,
  raw: 0,
  low: 0,
  mid: 0,
  high: 0,
  on: false,
});
