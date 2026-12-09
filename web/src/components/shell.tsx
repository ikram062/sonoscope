import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Library as LibraryIcon, Sparkles, Split } from "lucide-react";
import { useScroll, useMotionValueEvent } from "motion/react";
import { useState } from "react";
import { Logo } from "./brand/logo";
import { AccountActions } from "./auth";
import { Atmosphere } from "./fx/atmosphere";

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
    to: "/library",
    label: "Library",
    icon: LibraryIcon,
    tint: "text-iris",
    match: (p: string) => p.startsWith("/library"),
  },
];

/** Full-width app header: logo and navigation on the left, account on the right. */
export function Nav() {
  const { pathname } = useLocation();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 4));

  return (
    <header
      className={`frost fixed inset-x-0 top-0 z-50 border-b transition-colors duration-300 ${scrolled ? "border-white/[.08] bg-ink/70" : "border-white/[.05] bg-ink/25"}`}
    >
      <div className="container-wide flex h-16 items-center gap-3 sm:gap-8">
        <Logo />
        <nav aria-label="Main" className="flex items-center gap-0.5 sm:gap-1">
          {tabs.map((t) => {
            const active = t.match(pathname);
            return (
              <Link
                key={t.to}
                to={t.to}
                aria-current={active ? "page" : undefined}
                aria-label={t.label}
                className={`flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm transition-colors sm:px-3 ${active ? "bg-white/[.07] text-paper" : "text-paper/60 hover:text-paper"}`}
              >
                <t.icon size={15} className={active ? t.tint : ""} />
                <span className="hidden md:inline">{t.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <AccountActions />
        </div>
      </div>
    </header>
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
          <span>Built for producers who dig.</span>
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
      <Nav />
      <div className="relative pt-16">{children}</div>
    </main>
  );
}
