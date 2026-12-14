import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Blend as BlendIcon, Disc3, Gauge, Library as LibraryIcon, Sparkles, Split } from "lucide-react";
import {
  MotionConfig,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useScroll,
  useSpring,
  useTransform,
  useVelocity,
} from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Logo } from "./brand/logo";
import { AccountActions } from "./auth";
import { Atmosphere } from "./fx/atmosphere";
import { NowPlayingBackdrop, NowPlayingPill } from "./now-playing";
import { UploadConsentDialog } from "./upload-consent";

const tabs = [
  {
    to: "/stems",
    label: "Stem Separator",
    icon: Split,
    tint: "text-mint",
    match: (p: string) => p.startsWith("/stems"),
  },
  {
    to: "/upload",
    label: "AI Sample Finder",
    icon: Sparkles,
    tint: "text-orchid",
    match: (p: string) => p === "/upload" || p === "/processing" || p.startsWith("/result"),
  },
  {
    to: "/search",
    label: "Song Search",
    icon: Disc3,
    tint: "text-peach",
    match: (p: string) => p.startsWith("/search"),
  },
  {
    to: "/blend",
    label: "Blend",
    icon: BlendIcon,
    tint: "text-mint",
    beta: true,
    match: (p: string) => p.startsWith("/blend"),
  },
  {
    to: "/tools/bpm-key",
    label: "BPM & Key",
    icon: Gauge,
    tint: "text-iris",
    match: (p: string) => p.startsWith("/tools/bpm-key"),
  },
  {
    to: "/library",
    label: "Library",
    icon: LibraryIcon,
    tint: "text-iris",
    match: (p: string) => p.startsWith("/library"),
  },
];

/** A small "Beta" tag for features in their first version. */
export function BetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`rounded-full border border-mint/30 bg-mint/10 px-1.5 py-px align-middle font-sans text-[10px] font-medium uppercase not-italic leading-4 tracking-wider text-mint ${className}`}
    >
      Beta
    </span>
  );
}

type Rect = { x: number; w: number };

/** Lens springs: a glide that lands without bouncing, a tight follow for dragging. */
const SLIDE = { type: "spring", stiffness: 340, damping: 38, mass: 1 } as const;
const FOLLOW = { type: "spring", stiffness: 900, damping: 60 } as const;
const PRESS = { type: "spring", stiffness: 420, damping: 40 } as const;

/**
 * The app header: logo left, tabs in the exact middle, account right. The tabs and the
 * account sit in floating liquid-glass bars. Under the current tab sits a glass lens that
 * glides to the next tab, catching a little light and drawing out slightly with its speed.
 * Press a tab and it heads there at once; drag across the bar and it follows the pointer.
 */
export function Nav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 4));
  const glide = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 } as const;

  const active = tabs.findIndex((t) => t.match(pathname));
  const activeRef = useRef(active);
  const navRef = useRef<HTMLElement>(null);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const rects = useRef<Rect[]>([]);
  const at = useRef(-1); // the tab the lens is on or heading to
  const drag = useRef<{ id: number; x0: number; tab: number; moved: boolean } | null>(null);

  const x = useMotionValue(0);
  const w = useMotionValue(0);
  const shown = useMotionValue(0);
  const press = useMotionValue(0);
  const vx = useVelocity(x);
  const speed = useTransform(vx, (v) => Math.min(Math.abs(v) / 1800, 1));
  const lift = useSpring(
    useTransform([speed, press], (v: number[]) => Math.max(...v)),
    { stiffness: 300, damping: 40 },
  );
  const stretch = useSpring(
    useTransform(vx, (v) => Math.min(Math.abs(v) / 40000, 0.05)),
    { stiffness: 400, damping: 45 },
  );
  const scaleX = useTransform([lift, stretch, shown], ([l, s, o]: number[]) => (1 + 0.015 * l + s) * (0.94 + 0.06 * o));
  const scaleY = useTransform([lift, stretch, shown], ([l, s, o]: number[]) => (1 + 0.015 * l - 0.3 * s) * (0.94 + 0.06 * o));
  const glint = useTransform(lift, (l) => 0.55 * l);

  const measure = useCallback(() => {
    rects.current = links.current.map((el) => (el ? { x: el.offsetLeft, w: el.offsetWidth } : { x: 0, w: 0 }));
  }, []);

  const nearest = useCallback((px: number) => {
    let best = 0;
    rects.current.forEach((r, i) => {
      const b = rects.current[best];
      if (Math.abs(px - (r.x + r.w / 2)) < Math.abs(px - (b.x + b.w / 2))) best = i;
    });
    return best;
  }, []);

  const moveTo = useCallback(
    (i: number) => {
      at.current = i;
      if (i < 0) {
        animate(shown, 0, { duration: 0.25, ease: "easeOut" });
        return;
      }
      const r = rects.current[i];
      if (!r) return;
      if (shown.get() < 0.05) {
        // Appearing (first paint, or back on a tabbed page): no slide, just a soft pop in place.
        x.jump(r.x);
        w.jump(r.w);
        animate(shown, 1, { duration: 0.35, ease: [0.22, 1, 0.36, 1] });
        return;
      }
      animate(x, r.x, SLIDE);
      animate(w, r.w, SLIDE);
    },
    [shown, x, w],
  );

  useLayoutEffect(() => {
    activeRef.current = active;
    if (!rects.current.length) measure();
    if (at.current !== active || (active >= 0 && shown.get() < 0.05)) moveTo(active);
  }, [active, measure, moveTo, shown]);

  // Widths change with the breakpoint and when the font loads: keep the lens on its tab.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const ro = new ResizeObserver(() => {
      measure();
      const r = rects.current[at.current];
      if (r && !drag.current) {
        x.jump(r.x);
        w.jump(r.w);
      }
    });
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measure, x, w]);

  const localX = (clientX: number) => clientX - (navRef.current?.getBoundingClientRect().left ?? 0);

  const settle = () => {
    animate(press, 0, PRESS);
    if (at.current !== activeRef.current) moveTo(activeRef.current);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    measure();
    const tab = nearest(localX(e.clientX));
    drag.current = { id: e.pointerId, x0: e.clientX, tab, moved: false };
    animate(press, 1, PRESS);
    if (tab !== at.current) moveTo(tab);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x0) < 6) return;
      d.moved = true;
      navRef.current?.setPointerCapture(e.pointerId);
    }
    const px = localX(e.clientX);
    const i = nearest(px);
    const r = rects.current[i];
    const first = rects.current[0];
    const last = rects.current[rects.current.length - 1];
    at.current = i;
    animate(w, r.w, FOLLOW);
    animate(x, Math.min(Math.max(px - r.w / 2, first.x), last.x + last.w - r.w), FOLLOW);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    animate(press, 0, PRESS);
    if (d.moved) {
      // Captured: the click lands on the bar, not a link, so the drag decides where to go.
      const i = nearest(localX(e.clientX));
      moveTo(i);
      if (i !== activeRef.current) navigate(tabs[i].to);
      return;
    }
    // A plain press on a tab: the link's own click navigates, and the lens is already on
    // its way. A press in the bar's edge or between two tabs hits no link, so go to the
    // tab the lens moved to, rather than leaving it there with nothing happening.
    if (!(e.target as Element).closest("a")) {
      if (d.tab !== activeRef.current) navigate(tabs[d.tab].to);
      else settle();
    }
  };

  const onPointerCancel = () => {
    if (!drag.current) return;
    drag.current = null;
    settle();
  };

  return (
    <MotionConfig reducedMotion="never">
      <header className="fixed inset-x-0 top-0 z-50">
        {/* Shade behind the bars so they read over anything; deepens once the page scrolls. */}
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-ink/85 via-ink/40 to-transparent transition-opacity duration-500 ${scrolled ? "opacity-100" : "opacity-60"}`}
        />
        <div className="container-wide relative grid h-16 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          <div className="flex min-w-0 items-center">
            <Logo />
          </div>
          <nav
            ref={navRef}
            aria-label="Main"
            onMouseLeave={() => setHover(null)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={(e) => {
              if (drag.current && !drag.current.moved && drag.current.id === e.pointerId) onPointerCancel();
            }}
            className="liquid flex touch-pan-y select-none items-center gap-0.5 rounded-[18px] p-1"
          >
            <motion.span
              aria-hidden
              className="liquid-lens pointer-events-none absolute left-0 top-1 h-9 rounded-[14px] will-change-transform"
              style={{ x, width: w, scaleX, scaleY, opacity: shown }}
            >
              <motion.span className="liquid-drop absolute inset-0 rounded-[inherit]" style={{ opacity: glint }} />
            </motion.span>
            {tabs.map((t, i) => {
              const on = i === active;
              return (
                <Link
                  key={t.to}
                  ref={(el) => {
                    links.current[i] = el;
                  }}
                  to={t.to}
                  draggable={false}
                  onMouseEnter={() => setHover(t.to)}
                  aria-current={on ? "page" : undefined}
                  aria-label={"beta" in t ? `${t.label} (beta)` : t.label}
                  title={"beta" in t ? `${t.label} (beta)` : t.label}
                  className={`relative flex h-9 items-center whitespace-nowrap rounded-[14px] px-2.5 text-sm transition-colors duration-300 sm:px-3 ${on ? "text-paper" : "text-paper/60 hover:text-paper"}`}
                >
                  {hover === t.to && !on && (
                    <motion.span
                      layoutId="nav-hover"
                      aria-hidden
                      transition={glide}
                      className="absolute inset-0 -z-10 rounded-[14px] bg-white/[.05]"
                    />
                  )}
                  <span className="flex items-center gap-2">
                    <t.icon size={15} className={`transition-colors duration-300 ${on ? t.tint : ""}`} />
                    <span className="hidden min-[1360px]:inline">{t.label}</span>
                    {"beta" in t && <BetaBadge className="hidden min-[1360px]:inline-block" />}
                  </span>
                </Link>
              );
            })}
          </nav>
          <div className="flex min-w-0 items-center justify-end">
            <div className="liquid flex items-center gap-1 rounded-[18px] p-1">
              <AccountActions />
            </div>
          </div>
        </div>
      </header>
    </MotionConfig>
  );
}

function FooterColumn({ title, items }: { title: string; items: [string, string][] }) {
  return (
    <div>
      <p className="text-sm font-medium text-paper/85">{title}</p>
      <ul className="mt-4 space-y-3 text-sm text-paper/50">
        {items.map(([label, to]) => (
          <li key={to}>
            <Link to={to} className="transition-colors hover:text-paper">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="relative mt-16 border-t border-white/[.07] bg-ink/40">
      <div className="container-wide grid gap-12 py-14 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-6 text-paper/45">
            Find the loop worth sampling in any track: stems separated, loops measured on the beat,
            ready for your session.
          </p>
        </div>
        <FooterColumn
          title="Product"
          items={[
            ["Stem Separator", "/stems"],
            ["AI Sample Finder", "/upload"],
            ["Library", "/library"],
            ["BPM & key finder", "/tools/bpm-key"],
            ["Pricing", "/pricing"],
          ]}
        />
        <FooterColumn
          title="Account"
          items={[
            ["My account", "/account"],
            ["Sign in", "/sign-in"],
            ["Create an account", "/sign-up"],
          ]}
        />
      </div>
      <div className="border-t border-white/[.06]">
        <div className="container-wide flex flex-wrap items-center justify-between gap-3 py-5 text-xs text-paper/35">
          <span>© 2026 Sonoscope</span>
          <span className="flex gap-4">
            <Link to="/terms" className="hover:text-paper">Terms</Link>
            <Link to="/privacy" className="hover:text-paper">Privacy</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}

/** Persistent chrome: the header. Pages animate inside it. */
export function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="relative min-h-screen overflow-x-clip bg-ink text-paper">
      <Atmosphere />
      {/* The playing song's cover behind every page (and its mini player). */}
      <NowPlayingBackdrop />
      <Nav />
      <div className="relative pt-16">{children}</div>
      <NowPlayingPill />
      <UploadConsentDialog />
    </main>
  );
}
