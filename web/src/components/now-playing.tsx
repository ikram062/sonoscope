import { type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Pause, Play, X } from "lucide-react";
import { BeatBackdrop } from "./beat-backdrop";
import {
  NowPlayingContext,
  useNowPlaying,
  usePreviewPlayer,
} from "../lib/now-playing";

/** The app's one preview player: a song keeps playing from page to page. */
export function NowPlayingProvider({ children }: { children: ReactNode }) {
  const player = usePreviewPlayer();
  return (
    <NowPlayingContext.Provider value={player}>
      {children}
    </NowPlayingContext.Provider>
  );
}

const coverOf = () =>
  document.querySelector<HTMLElement>("[data-now-playing-cover]");

/**
 * The cover behind the whole app, alive with the music: the open song page's cover,
 * or, anywhere else, the cover of the song that's playing (fading out when it stops).
 */
export function NowPlayingBackdrop() {
  const { stage, song, playing, signal } = useNowPlaying();
  const art = stage?.artwork ?? (playing && song?.artwork ? song.artwork : null);
  const focus = stage?.focus ?? coverOf;
  return (
    <AnimatePresence>
      {art && (
        <motion.div
          key={art}
          aria-hidden
          className="pointer-events-none fixed inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.9, ease: "easeOut" }}
        >
          <BeatBackdrop
            artwork={art}
            signal={signal}
            focus={focus}
            ghost={!!stage}
            className="size-full"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const songKey = (s: { artist: string; title: string }) =>
  `${s.artist}|${s.title}`;

/**
 * The song that's playing, away from its own page: its cover (the backdrop's light
 * comes from it), play and pause, a way back to the song, and close.
 */
export function NowPlayingPill() {
  const { song, playing, toggle, clear } = useNowPlaying();
  const location = useLocation();
  const navigate = useNavigate();
  const onItsPage =
    !!song &&
    location.pathname === "/search" &&
    new URLSearchParams(location.search).get("song") === songKey(song);
  const show = !!song?.preview && !onItsPage;
  const on = !!song?.preview && playing === song.preview;

  return (
    <AnimatePresence>
      {show && song && (
        <motion.div
          key="now-playing"
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ type: "spring", stiffness: 380, damping: 34 }}
          className="liquid fixed bottom-5 right-5 z-40 flex w-[min(340px,calc(100vw-2.5rem))] items-center gap-2 rounded-[20px] p-1.5 pr-2"
        >
          <button
            type="button"
            onClick={() =>
              navigate(
                `/search?${new URLSearchParams({ song: songKey(song) })}`,
                { state: { song } },
              )
            }
            className="flex min-w-0 flex-1 items-center gap-3 rounded-[14px] text-left"
          >
            <span
              data-now-playing-cover
              className="size-11 shrink-0 overflow-hidden rounded-[12px] bg-white/[.06]"
            >
              {song.artwork && (
                <img src={song.artwork} alt="" className="size-full object-cover" />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-paper">
                {song.title}
              </span>
              <span className="block truncate text-xs text-paper/50">
                {song.artist}
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label={on ? "Pause preview" : "Play preview"}
            onClick={() => toggle(song.preview!)}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-paper text-ink transition-transform active:scale-95"
          >
            {on ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <Play size={15} fill="currentColor" className="translate-x-px" />
            )}
          </button>
          <button
            type="button"
            aria-label="Close the player"
            onClick={clear}
            className="grid size-8 shrink-0 place-items-center rounded-full text-paper/50 transition-colors hover:bg-white/[.06] hover:text-paper"
          >
            <X size={15} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
