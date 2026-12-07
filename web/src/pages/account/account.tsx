import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import Tooltip from "@mui/material/Tooltip";
import { ArrowUpRight, AudioLines, FileAudio, LogOut, Plus, Search, SearchX, SlidersHorizontal, Trash2, UserRound } from "lucide-react";
import { Avatar } from "../../components/auth";
import { useAccount, useAuth } from "../../lib/auth-context";
import { Footer } from "../../components/shell";
import { Eyebrow, Serif, Switch, Toast } from "../../components/ui";
import { defaultPreferences, usePreferences } from "../../lib/preferences";
import { btn } from "../../lib/styles";
import { alpha, fakeLibrary, formatTime, genreColor, genres } from "../../lib/sonoscope";
import { fadeUp, stagger } from "../../lib/motion";

/* ---------- data ---------- */

/** The tracks behind the saved loops. Demo data until the library comes from the API. */
type Track = {
  id: string;
  name: string;
  format: string;
  sizeMb: number;
  duration: number;
  genre: string;
  bpm: number;
  musicalKey: string;
  added: string;
  loops: number;
};

const MB_PER_SECOND: Record<string, number> = { WAV: 0.17, AIFF: 0.17, MP3: 0.04, FLAC: 0.09 };
const STORAGE_MB = 1024;

const demoTracks: Track[] = fakeLibrary.map((x) => {
  const format = (x.title.split(".").pop() ?? "wav").toUpperCase();
  return {
    id: x.id,
    name: x.title,
    format,
    sizeMb: x.duration * (MB_PER_SECOND[format] ?? 0.17),
    duration: x.duration,
    genre: x.genre,
    bpm: x.bpm,
    musicalKey: x.musicalKey,
    added: x.added,
    loops: 1,
  };
});

/* ---------- shared bits ---------- */

function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}

function SectionTitle({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h2 className="text-xl font-medium tracking-[-.02em]">{title}</h2>
        <p className="mt-1 text-sm text-paper/50">{body}</p>
      </div>
      {action}
    </div>
  );
}

/* ---------- My sounds ---------- */

function Stat({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="px-5 py-4 even:border-l sm:border-l sm:first:border-l-0 [&:nth-child(n+3)]:border-t sm:[&:nth-child(n+3)]:border-t-0">
      <p className="label-mono">{label}</p>
      <p className="mt-2 text-2xl font-medium tracking-[-.03em]">{value}</p>
      {children}
    </div>
  );
}

function TrackRow({ t, onDelete }: { t: Track; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const c = genreColor[t.genre] ?? "#f4f1ea";
  return (
    <motion.li
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2 }}
      className="overflow-hidden"
    >
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4 px-5 py-4 transition-colors hover:bg-white/[.02] md:grid-cols-[auto_minmax(0,2fr)_1fr_1fr_auto]">
        <span className="grid size-10 place-items-center rounded-lg" style={{ background: alpha(c, 0.14), color: c }}>
          <FileAudio size={17} />
        </span>
        <div className="min-w-0">
          <Link to={`/result/${t.id}`} className="block truncate text-sm font-medium text-paper/90 hover:underline">
            {t.name}
          </Link>
          <p className="mt-0.5 font-mono text-[11px] text-paper/40">
            {t.format} · {t.sizeMb.toFixed(1)} MB · {formatTime(t.duration)}
          </p>
        </div>
        <div className="hidden text-sm md:block">
          <span className="flex items-center gap-1.5 text-paper/75">
            <span className="size-1.5 rounded-full" style={{ background: c }} />
            {t.genre}
          </span>
          <span className="mt-0.5 block text-xs text-paper/40">
            {t.bpm} BPM · <span className="font-serif text-[13px] italic">{t.musicalKey}</span>
          </span>
        </div>
        <div className="hidden text-sm md:block">
          <span className="text-paper/75">
            {t.loops} {t.loops === 1 ? "loop" : "loops"} · 6 stems
          </span>
          <span className="mt-0.5 block text-xs text-paper/40">Added {t.added.toLowerCase()}</span>
        </div>
        <div className="flex items-center gap-1">
          {confirming ? (
            <>
              <button type="button" onClick={() => setConfirming(false)} className={`${btn.ghost} h-8 px-2.5 text-xs`}>
                Cancel
              </button>
              <button
                type="button"
                onClick={onDelete}
                className="h-8 rounded-lg border border-danger/30 bg-danger/10 px-2.5 text-xs text-danger transition-colors hover:bg-danger/20"
              >
                Delete
              </button>
            </>
          ) : (
            <>
              <Tooltip title="Open result">
                <Link
                  to={`/result/${t.id}`}
                  aria-label={`Open ${t.name}`}
                  className="grid size-8 place-items-center rounded-lg text-paper/50 transition-colors hover:bg-white/[.06] hover:text-paper"
                >
                  <ArrowUpRight size={15} />
                </Link>
              </Tooltip>
              <Tooltip title="Delete">
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  aria-label={`Delete ${t.name}`}
                  className="grid size-8 place-items-center rounded-lg text-paper/50 transition-colors hover:bg-danger/10 hover:text-danger"
                >
                  <Trash2 size={15} />
                </button>
              </Tooltip>
            </>
          )}
        </div>
      </div>
    </motion.li>
  );
}

function MySounds() {
  const [tracks, setTracks] = useState(demoTracks);
  const [query, setQuery] = useState("");
  const [toast, setToast] = useToast();
  const used = tracks.reduce((n, t) => n + t.sizeMb, 0);
  const shown = tracks.filter((t) => t.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <>
      <SectionTitle
        title="My sounds"
        body="Every track you've analyzed, with its stems and loops."
        action={
          <Link to="/upload" className={`${btn.secondary} h-9 px-3.5`}>
            <Plus size={15} /> Add a track
          </Link>
        }
      />

      <div className="glass grid grid-cols-2 overflow-hidden rounded-xl sm:grid-cols-3">
        <Stat label="Tracks" value={tracks.length} />
        <Stat label="Loops saved" value={tracks.reduce((n, t) => n + t.loops, 0)} />
        <Stat label="Storage" value={`${used.toFixed(0)} MB`}>
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[.07]">
            <div className="h-full rounded-full bg-mint" style={{ width: `${Math.max(1, (used / STORAGE_MB) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-paper/40">of {STORAGE_MB / 1024} GB on the free plan</p>
        </Stat>
      </div>

      <label className="relative mt-6 block max-w-sm">
        <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-paper/35" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your sounds"
          aria-label="Search your sounds"
          className="h-10 w-full rounded-[10px] border border-white/[.1] bg-white/[.03] pl-10 pr-3 text-sm text-paper outline-none transition-colors placeholder:text-paper/35 focus:border-white/25"
        />
      </label>

      <div className="glass mt-4 overflow-hidden rounded-2xl">
        <div className="hidden grid-cols-[auto_minmax(0,2fr)_1fr_1fr_auto] gap-4 border-b border-white/[.06] px-5 py-2.5 md:grid">
          <span className="w-10" />
          <span className="label-mono">Track</span>
          <span className="label-mono">Genre</span>
          <span className="label-mono">Output</span>
          <span className="w-[68px]" />
        </div>
        <ul className="divide-y divide-white/[.06]">
          <AnimatePresence initial={false}>
            {shown.map((t) => (
              <TrackRow
                key={t.id}
                t={t}
                onDelete={() => {
                  setTracks((all) => all.filter((x) => x.id !== t.id));
                  setToast(`Deleted ${t.name}`);
                }}
              />
            ))}
          </AnimatePresence>
        </ul>
        {shown.length === 0 && (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <SearchX size={24} className="text-paper/30" />
            <p className="mt-4 text-paper/75">
              {tracks.length === 0 ? (
                <>
                  No <Serif>sounds</Serif> yet.
                </>
              ) : (
                "No tracks match that search."
              )}
            </p>
            {tracks.length === 0 && (
              <Link to="/upload" className={`${btn.primary} mt-5 h-10`}>
                Analyze your first track
              </Link>
            )}
          </div>
        )}
      </div>
      <Toast message={toast} />
    </>
  );
}

/* ---------- Preferences ---------- */

function PrefRow({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 px-5 py-5">
      <div className="max-w-md">
        <p className="text-sm font-medium text-paper/90">{title}</p>
        <p className="mt-1 text-sm leading-6 text-paper/50">{body}</p>
      </div>
      {children}
    </div>
  );
}

function PrefGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="label-mono mb-3">{label}</p>
      <div className="glass divide-y divide-white/[.06] rounded-2xl">{children}</div>
    </div>
  );
}

function Preferences() {
  const { prefs, update, reset } = usePreferences();
  const [toast, setToast] = useToast();
  const set = (patch: Parameters<typeof update>[0]) => {
    update(patch);
    setToast("Preferences saved");
  };
  const isDefault = JSON.stringify(prefs) === JSON.stringify(defaultPreferences);

  return (
    <>
      <SectionTitle
        title="Preferences"
        body="How Sonoscope starts each analysis. Saved on this device as you change them."
        action={
          <button type="button" disabled={isDefault} onClick={() => set(defaultPreferences)} className={`${btn.ghost} h-9 disabled:opacity-40`}>
            Reset to defaults
          </button>
        }
      />
      <div className="space-y-8">
        <PrefGroup label="Analysis">
          <PrefRow title="Default genre" body="Pre-selected when you start a new analysis.">
            <div role="radiogroup" aria-label="Default genre" className="flex flex-wrap gap-1.5">
              {genres.map((g) => {
                const on = prefs.defaultGenre === g;
                return (
                  <button
                    key={g}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set({ defaultGenre: g })}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${on ? "border-white/25 bg-white/[.08] text-paper" : "border-white/[.08] text-paper/55 hover:border-white/[.16] hover:text-paper"}`}
                  >
                    <span className="size-1.5 rounded-full" style={{ background: genreColor[g] }} />
                    {g}
                  </button>
                );
              })}
            </div>
          </PrefRow>
          <PrefRow
            title="Start with vocals muted"
            body="Results open with the vocal stem off, so the loop is ready for your drums and toplines."
          >
            <Switch label="Start with vocals muted" checked={prefs.muteVocals} onChange={(v) => set({ muteVocals: v })} />
          </PrefRow>
        </PrefGroup>

        <PrefGroup label="Playback">
          <PrefRow title="Play the loop when results open" body="Start listening as soon as an analysis finishes.">
            <Switch label="Play the loop when results open" checked={prefs.autoplay} onChange={(v) => set({ autoplay: v })} />
          </PrefRow>
        </PrefGroup>

        <PrefGroup label="Appearance">
          <PrefRow title="Animated background" body="Let the colour mist behind the app drift slowly.">
            <Switch
              label="Animated background"
              checked={prefs.animatedBackground}
              onChange={(v) => set({ animatedBackground: v })}
            />
          </PrefRow>
          <PrefRow title="Reduce motion" body="Replace movement in the interface with simple fades.">
            <Switch label="Reduce motion" checked={prefs.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />
          </PrefRow>
        </PrefGroup>
        <p className="text-xs text-paper/35">
          Preferences stay in this browser.{" "}
          <button type="button" onClick={reset} className="underline decoration-white/20 underline-offset-2 hover:text-paper/60">
            Clear them
          </button>
          .
        </p>
      </div>
      <Toast message={toast} />
    </>
  );
}

/* ---------- Profile & security ---------- */

function ProfileRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 px-5 py-4 sm:grid-cols-[180px_1fr] sm:items-center">
      <span className="text-sm text-paper/50">{label}</span>
      <span className="min-w-0 truncate text-sm text-paper/90">{children}</span>
    </div>
  );
}

function Profile() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const joined = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
    : "—";
  return (
    <>
      <SectionTitle title="Profile" body="The details on your Sonoscope account." />
      <div className="glass divide-y divide-white/[.06] rounded-2xl">
        <ProfileRow label="Username">{user?.username}</ProfileRow>
        <ProfileRow label="Email">{user?.email}</ProfileRow>
        <ProfileRow label="Member since">{joined}</ProfileRow>
        <ProfileRow label="Password">
          <span className="font-mono tracking-[.2em] text-paper/60">••••••••</span>
        </ProfileRow>
      </div>

      <p className="label-mono mb-3 mt-8">Session</p>
      <div className="glass flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-4">
        <div>
          <p className="text-sm font-medium text-paper/90">Sign out of this browser</p>
          <p className="mt-1 text-sm text-paper/50">You'll need your email and password to sign back in.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            signOut();
            navigate("/");
          }}
          className={`${btn.secondary} h-10`}
        >
          <LogOut size={15} /> Sign out
        </button>
      </div>
    </>
  );
}

/* ---------- Page ---------- */

const sections = [
  { to: "sounds", label: "My sounds", short: "Sounds", icon: AudioLines },
  { to: "preferences", label: "Preferences", short: "Preferences", icon: SlidersHorizontal },
  { to: "profile", label: "Profile", short: "Profile", icon: UserRound },
];

function HeaderLayout({ avatar, title, meta }: { avatar: ReactNode; title: ReactNode; meta: ReactNode }) {
  return (
    <motion.div variants={stagger(0.06)} className="flex flex-wrap items-center gap-5">
      <motion.div variants={fadeUp}>{avatar}</motion.div>
      <motion.div variants={fadeUp} className="min-w-0">
        <Eyebrow>Account</Eyebrow>
        <h1 className="mt-2 truncate text-3xl font-medium tracking-[-.035em] sm:text-4xl">{title}</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-paper/50">
          {meta}
          <span className="rounded-md border border-white/[.1] px-2 py-0.5 text-xs text-paper/65">Free plan</span>
        </p>
      </motion.div>
    </motion.div>
  );
}

function Header() {
  const { user, name, email } = useAccount();
  const since = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : null;
  return (
    <HeaderLayout
      avatar={<Avatar size={64} />}
      title={name}
      meta={
        <>
          {email && <span>{email}</span>}
          {since && (
            <>
              <span className="size-1 rounded-full bg-paper/20" />
              <span>Member since {since}</span>
            </>
          )}
        </>
      }
    />
  );
}

export default function AccountPage() {
  return (
    <>
      <section className="container-page pb-16 pt-10 sm:pt-14">
        <Header />
        <div className="mt-10 grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <motion.nav
            variants={fadeUp}
            aria-label="Account"
            className="-mx-1 flex gap-1 overflow-x-auto lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:self-start"
          >
            {sections.map(({ to, label, short, icon: Icon }) => (
              <NavLink
                key={to}
                to={`/account/${to}`}
                className={({ isActive }) =>
                  `flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${isActive ? "bg-white/[.07] text-paper" : "text-paper/55 hover:bg-white/[.03] hover:text-paper"}`
                }
              >
                <Icon size={15} className="opacity-70" />
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </NavLink>
            ))}
          </motion.nav>
          <motion.div variants={fadeUp} className="min-w-0">
            <Routes>
              <Route index element={<Navigate to="sounds" replace />} />
              <Route path="sounds" element={<MySounds />} />
              <Route path="preferences" element={<Preferences />} />
              <Route path="profile" element={<Profile />} />
              <Route path="*" element={<Navigate to="sounds" replace />} />
            </Routes>
          </motion.div>
        </div>
      </section>
      <Footer />
    </>
  );
}
