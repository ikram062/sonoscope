import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ExternalLink, LoaderCircle, Pause, Play, Search, X } from "lucide-react";
import { getLyrics, searchSongs, type Lyrics, type SongHit } from "../lib/lyrics-api";
import { LyricsView } from "./lyrics";
import { track } from "../lib/analytics";

const year = (iso: string | null) => (iso ? new Date(iso).getFullYear() : null);

/** Plays one preview at a time; the hook's owner shows the state. */
function usePreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  useEffect(() => () => audio.current?.pause(), []);
  const toggle = (url: string) => {
    if (playing === url) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    audio.current?.pause();
    const a = new Audio(url);
    a.volume = 0.8;
    a.ontimeupdate = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    a.onended = () => setPlaying(null);
    void a.play().then(() => track("song_preview_played"), () => setPlaying(null));
    audio.current = a;
    setProgress(0);
    setPlaying(url);
  };
  const stop = () => {
    audio.current?.pause();
    setPlaying(null);
  };
  return { playing, progress, toggle, stop };
}

/**
 * "Search any song": live results from the catalogue, then the song's page with its
 * cover, a 30 s preview, details and lyrics. Picking a song doesn't fetch its audio
 * (no catalogue allows that): the person adds their own file to find the loop.
 */
export function SongSearch({ onPick, picked }: { onPick: (song: SongHit | null) => void; picked: SongHit | null }) {
  const [q, setQ] = useState("");
  // Results are kept with the query they answer: a reply for an older query is never shown.
  const [found, setFound] = useState<{ q: string; songs: SongHit[] } | null>(null);
  const [open, setOpen] = useState(false);
  const preview = usePreview();
  const query = q.trim();
  const results = query.length >= 2 && found?.q === query ? found.songs : null;
  const loading = query.length >= 2 && found?.q !== query;

  useEffect(() => {
    if (query.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      searchSongs(query)
        .then((songs) => alive && setFound({ q: query, songs }))
        .catch(() => alive && setFound({ q: query, songs: [] }));
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  const choose = (s: SongHit) => {
    preview.stop();
    setOpen(false);
    setQ("");
    onPick(s);
    track("song_picked", { genre: s.appGenre });
  };

  if (picked) return <SongPage song={picked} preview={preview} onClear={() => onPick(null)} />;

  return (
    <div className="relative">
      <label className="relative block">
        <span className="sr-only">Search any song</span>
        <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-paper/40" />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Search any song: its story, lyrics and a preview"
          className="h-14 w-full rounded-2xl border border-white/[.1] bg-white/[.03] pl-11 pr-11 text-[15px] text-paper shadow-[0_0_0_1px_rgba(255,255,255,.02)] backdrop-blur placeholder:text-paper/35 focus:border-white/25 focus:bg-white/[.05] focus:outline-none"
        />
        {loading && (
          <LoaderCircle size={16} className="absolute right-4 top-1/2 -translate-y-1/2 animate-spin text-paper/40" />
        )}
      </label>

      <AnimatePresence>
        {open && results && (
          <motion.ul
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="absolute inset-x-0 top-[calc(100%+8px)] z-30 overflow-hidden rounded-2xl border border-white/[.1] bg-ink/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            {results.length === 0 ? (
              <li className="px-4 py-5 text-center text-sm text-paper/45">No songs found.</li>
            ) : (
              results.map((s) => (
                <li key={`${s.artist}|${s.title}`}>
                  <div
                    role="button"
                    tabIndex={0}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(s)}
                    onKeyDown={(e) => e.key === "Enter" && choose(s)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[.06] focus:bg-white/[.06] focus:outline-none"
                  >
                    <span className="relative size-11 shrink-0 overflow-hidden rounded-lg bg-white/[.05]">
                      {s.artwork && <img src={s.artwork} alt="" className="size-full object-cover" loading="lazy" />}
                      {s.preview && (
                        <button
                          type="button"
                          aria-label={preview.playing === s.preview ? "Pause preview" : "Play preview"}
                          onClick={(e) => {
                            e.stopPropagation();
                            preview.toggle(s.preview!);
                          }}
                          className={`absolute inset-0 grid place-items-center bg-ink/55 text-paper transition-opacity ${preview.playing === s.preview ? "opacity-100" : "opacity-0 hover:opacity-100"}`}
                        >
                          {preview.playing === s.preview ? <Pause size={15} /> : <Play size={15} />}
                        </button>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-paper">{s.title}</span>
                      <span className="block truncate text-xs text-paper/45">
                        {[s.artist, s.album, year(s.released)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    {s.genre && <span className="hidden shrink-0 text-[11px] text-paper/35 sm:block">{s.genre}</span>}
                  </div>
                </li>
              ))
            )}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

function SongPage({
  song,
  preview,
  onClear,
}: {
  song: SongHit;
  preview: ReturnType<typeof usePreview>;
  onClear: () => void;
}) {
  // Kept with the song they belong to; undefined while loading.
  const [found, setFound] = useState<{ song: SongHit; lyrics: Lyrics | null } | null>(null);
  const lyrics = found?.song === song ? found.lyrics : undefined;
  useEffect(() => {
    let alive = true;
    getLyrics(song.title, song.artist, song.duration)
      .then((l) => alive && setFound({ song, lyrics: l }))
      .catch(() => alive && setFound({ song, lyrics: null }));
    return () => {
      alive = false;
    };
  }, [song]);
  const isPlaying = preview.playing === song.preview;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
    >
      <div className="relative overflow-hidden rounded-2xl border border-white/[.08] bg-ink p-6">
        {song.artwork && (
          <div
            aria-hidden
            className="absolute inset-0 scale-125 bg-cover bg-center opacity-30 blur-3xl saturate-150"
            style={{ backgroundImage: `url(${song.artwork})` }}
          />
        )}
        <div className="relative">
          <div className="flex items-start justify-between gap-3">
            <p className="label-mono">The song</p>
            <button
              type="button"
              onClick={() => {
                preview.stop();
                onClear();
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-paper/50 hover:bg-white/[.06] hover:text-paper"
            >
              <X size={13} /> Another song
            </button>
          </div>
          <div className="mt-4 flex items-end gap-5">
            <div className="relative size-36 shrink-0 overflow-hidden rounded-xl shadow-[0_20px_60px_-20px_rgba(0,0,0,.8)] sm:size-44">
              {song.artwork ? (
                <img src={song.artwork} alt="" className="size-full object-cover" />
              ) : (
                <div className="size-full bg-white/[.05]" />
              )}
            </div>
            <div className="min-w-0 pb-1">
              <h2 className="text-2xl font-semibold leading-tight tracking-[-.03em] sm:text-3xl">{song.title}</h2>
              <p className="mt-1 text-paper/70">{song.artist}</p>
              <p className="mt-2 text-xs text-paper/40">
                {[song.album, year(song.released), song.genre].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>

          {song.preview && (
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => preview.toggle(song.preview!)}
                className="relative grid size-11 shrink-0 place-items-center rounded-full bg-paper text-ink transition-transform hover:scale-105"
                aria-label={isPlaying ? "Pause preview" : "Play preview"}
              >
                {isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="h-1 overflow-hidden rounded-full bg-white/[.1]">
                  <div
                    className="h-full rounded-full bg-paper/80 transition-[width] duration-200"
                    style={{ width: `${isPlaying ? preview.progress * 100 : 0}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-paper/40">30 s preview</p>
              </div>
              {song.appleUrl && (
                <a
                  href={song.appleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-paper/55 hover:text-paper"
                >
                  Listen on Apple Music <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}

          <div className="mt-6 rounded-xl border border-mint/20 bg-mint/[.06] px-4 py-3 text-sm leading-6 text-paper/75">
            <span className="text-mint">Find its loop:</span> add the song's file below and Sonoscope picks the
            section worth sampling. The lyrics will follow along with your track.
            <ArrowDown size={14} className="ml-1 inline text-mint" />
          </div>
        </div>
      </div>

      {lyrics === undefined ? (
        <div className="grid h-[420px] place-items-center rounded-2xl border border-white/[.08] bg-white/[.02]">
          <LoaderCircle size={18} className="animate-spin text-paper/40" />
        </div>
      ) : lyrics ? (
        <LyricsView lyrics={lyrics} artwork={song.artwork} />
      ) : (
        <div className="grid h-[420px] place-items-center rounded-2xl border border-white/[.08] bg-white/[.02] px-8 text-center text-sm text-paper/45">
          No lyrics found for this song yet.
        </div>
      )}
    </motion.div>
  );
}
