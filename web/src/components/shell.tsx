import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import Tooltip from "@mui/material/Tooltip";
import {
  House,
  Library as LibraryIcon,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Split,
  X,
} from "lucide-react";
import { Logo, Mark } from "./brand/logo";
import { CommandMenu } from "./command-menu";
import { btn } from "../lib/styles";
import { ease } from "../lib/motion";
import { fakeLibrary } from "../lib/sonoscope";
import { getSeparatorStatus, type SeparatorStatus } from "../lib/stems-api";

const nav = [
  { to: "/", label: "Home", icon: House, match: (p: string) => p === "/" },
  { to: "/stems", label: "Stem Separator", icon: Split, match: (p: string) => p.startsWith("/stems") },
  {
    to: "/upload",
    label: "AI Sample Finder",
    icon: Sparkles,
    match: (p: string) => p === "/upload" || p === "/processing" || p.startsWith("/result"),
  },
  { to: "/library", label: "Library", icon: LibraryIcon, match: (p: string) => p.startsWith("/library") },
];

function pageTitle(pathname: string) {
  if (pathname.startsWith("/result")) return ["AI Sample Finder", "Result"];
  if (pathname === "/processing") return ["AI Sample Finder", "Analyzing"];
  const item = nav.find((n) => n.match(pathname));
  return [item?.label ?? "Home"];
}

/* ---------- Storage helpers (per-viewer convenience only) ---------- */

function readCollapsed() {
  try {
    return localStorage.getItem("sono:sidebar") === "collapsed";
  } catch {
    return false;
  }
}
function writeCollapsed(v: boolean) {
  try {
    localStorage.setItem("sono:sidebar", v ? "collapsed" : "open");
  } catch {
    /* storage unavailable: the choice just won't persist */
  }
}

/* ---------- Separator status ---------- */

function useSeparatorStatus() {
  const [status, setStatus] = useState<SeparatorStatus>("checking");
  useEffect(() => {
    let alive = true;
    const check = () => getSeparatorStatus().then((s) => alive && setStatus(s));
    check();
    const t = setInterval(check, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return status;
}

const statusCopy: Record<SeparatorStatus, { label: string; detail: string; dot: string }> = {
  checking: { label: "Checking server…", detail: "Stem separator", dot: "bg-paper/30" },
  online: { label: "Separator online", detail: "Demucs htdemucs_6s", dot: "bg-success" },
  "not-installed": { label: "Separator not installed", detail: "See stems/README.md", dot: "bg-[#e8a26a]" },
  offline: { label: "Server offline", detail: "Run npm run dev in server/", dot: "bg-danger" },
};

/* ---------- Sidebar ---------- */

function SidebarContent({
  collapsed,
  onNavigate,
  status,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  status: SeparatorStatus;
}) {
  const { pathname } = useLocation();
  const s = statusCopy[status];

  const withTip = (label: string, node: ReactNode) =>
    collapsed ? (
      <Tooltip title={label} placement="right" describeChild>
        <span className="block">{node}</span>
      </Tooltip>
    ) : (
      node
    );

  return (
    <div className="flex h-full flex-col">
      <nav className="space-y-0.5 p-2">
        {!collapsed && <p className="px-2.5 pb-1.5 pt-2 text-[11px] font-medium text-paper/35">Workspace</p>}
        {nav.map((n) => {
          const active = n.match(pathname);
          return (
            <div key={n.to}>
              {withTip(
                n.label,
                <Link
                  to={n.to}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? n.label : undefined}
                  className={`relative flex h-9 items-center gap-3 rounded-md text-sm transition-colors ${collapsed ? "justify-center" : "px-2.5"} ${active ? "bg-white/[.07] text-paper" : "text-paper/60 hover:bg-white/[.04] hover:text-paper"}`}
                >
                  {active && <span className="absolute -left-2 top-2 h-5 w-[3px] rounded-r bg-brand" />}
                  <n.icon size={16} className={active ? "text-paper" : "text-paper/50"} />
                  {!collapsed && <span className="truncate">{n.label}</span>}
                </Link>,
              )}
            </div>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="mt-4 px-2">
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <p className="text-[11px] font-medium text-paper/35">Recent loops</p>
            <Link to="/library" onClick={onNavigate} className="text-[11px] text-paper/35 hover:text-paper">
              View all
            </Link>
          </div>
          <ul className="space-y-0.5">
            {fakeLibrary.map((l) => {
              const active = pathname === `/result/${l.id}`;
              return (
                <li key={l.id}>
                  <Link
                    to={`/result/${l.id}`}
                    onClick={onNavigate}
                    className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 transition-colors ${active ? "bg-white/[.07]" : "hover:bg-white/[.04]"}`}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: l.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-paper/80">{l.title}</span>
                      <span className="block font-mono text-[10px] text-paper/35">
                        {l.bpm} BPM · {l.musicalKey}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mt-auto p-2">
        {collapsed ? (
          <Tooltip title={s.label} placement="right">
            <span className="mx-auto flex size-9 items-center justify-center">
              <span className={`size-2 rounded-full ${s.dot}`} />
            </span>
          </Tooltip>
        ) : (
          <div className="rounded-lg border border-white/[.07] bg-ink px-3 py-2.5">
            <p className="flex items-center gap-2 text-xs text-paper/80">
              <span className="relative flex size-2">
                {status === "online" && (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-50" />
                )}
                <span className={`relative inline-flex size-2 rounded-full ${s.dot}`} />
              </span>
              {s.label}
            </p>
            <p className="mt-0.5 pl-4 text-[11px] text-paper/40">{s.detail}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Top bar ---------- */

function TopBar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { pathname } = useLocation();
  const crumbs = pageTitle(pathname);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-white/[.07] bg-ink/85 px-4 backdrop-blur-md lg:px-6">
      <button type="button" onClick={onMenu} aria-label="Open menu" className={`${btn.icon} lg:hidden`}>
        <Menu size={18} />
      </button>
      <span className="lg:hidden">
        <Logo />
      </span>
      <nav aria-label="Breadcrumb" className="hidden items-center gap-2 text-sm lg:flex">
        {crumbs.map((c, i) => (
          <span key={c} className="flex items-center gap-2">
            {i > 0 && <span className="text-paper/25">/</span>}
            <span className={i === crumbs.length - 1 ? "text-paper" : "text-paper/45"}>{c}</span>
          </span>
        ))}
      </nav>

      <button
        type="button"
        onClick={onSearch}
        className="ml-auto flex h-8 items-center gap-2 rounded-md border border-white/10 bg-ink-2 px-2.5 text-sm text-paper/45 transition-colors hover:border-white/20 hover:text-paper/70 md:w-72"
      >
        <Search size={14} />
        <span className="hidden flex-1 text-left md:inline">Search or jump to…</span>
        <kbd className="hidden rounded border border-white/10 px-1.5 font-mono text-[10px] md:inline">
          {isMac ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>
      {pathname !== "/upload" && (
        <Link to="/upload" className={`${btn.primary} hidden h-8 px-3 text-[13px] sm:inline-flex`}>
          <Sparkles size={14} /> Find a sample
        </Link>
      )}
    </header>
  );
}

/* ---------- Footer ---------- */

const footerLinks = [
  {
    title: "Tools",
    links: [["Stem Separator", "/stems"], ["AI Sample Finder", "/upload"], ["Library", "/library"]],
  },
  {
    title: "Built with",
    links: [["Demucs htdemucs_6s"], ["React and Vite"], ["Express and Prisma"]],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-white/[.07]">
      <div className="container-app grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-6 text-paper/50">
            Loop discovery and stem separation for beat producers. Built as a student project.
          </p>
        </div>
        {footerLinks.map((col) => (
          <div key={col.title}>
            <p className="text-sm font-medium text-paper/85">{col.title}</p>
            <ul className="mt-4 space-y-2.5 text-sm text-paper/50">
              {col.links.map(([label, to]) => (
                <li key={label}>
                  {to ? (
                    <Link to={to} className="transition-colors hover:text-paper">
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/[.07]">
        <div className="container-app flex h-14 items-center justify-between text-xs text-paper/40">
          <span>© 2026 sonoscope</span>
          <span>Your audio is deleted after each session.</span>
        </div>
      </div>
    </footer>
  );
}

/* ---------- Frame ---------- */

/** Persistent chrome: sidebar, top bar and command menu. Pages render beside them. */
export function Frame({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  const status = useSeparatorStatus();

  // Fixed bars (ActionBar) are portaled to <body>; tell them where the sidebar ends.
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-w", collapsed ? "4rem" : "16rem");
  }, [collapsed]);

  // Close the mobile drawer on navigation.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setDrawer(false);
  }

  const toggle = () => {
    writeCollapsed(!collapsed);
    setCollapsed(!collapsed);
  };

  return (
    <div className="flex min-h-screen text-paper">
      {/* Desktop sidebar */}
      <aside
        className="sticky top-0 hidden h-screen shrink-0 flex-col border-r border-white/[.07] bg-ink-2/70 transition-[width] duration-200 lg:flex"
        style={{ width: collapsed ? "4rem" : "16rem" }}
      >
        <div
          className={`flex h-14 shrink-0 items-center border-b border-white/[.07] ${collapsed ? "justify-center" : "justify-between pl-4 pr-2"}`}
        >
          {collapsed ? (
            <Tooltip title="Expand sidebar" placement="right">
              <button
                type="button"
                onClick={toggle}
                aria-label="Expand sidebar"
                className="group relative grid size-9 place-items-center rounded-md hover:bg-white/[.06]"
              >
                <span className="text-paper group-hover:opacity-0">
                  <Mark size={24} />
                </span>
                <PanelLeftOpen size={16} className="absolute text-paper/70 opacity-0 group-hover:opacity-100" />
              </button>
            </Tooltip>
          ) : (
            <>
              <Logo />
              <Tooltip title="Collapse sidebar" placement="right">
                <button type="button" onClick={toggle} aria-label="Collapse sidebar" className={btn.icon}>
                  <PanelLeftClose size={16} />
                </button>
              </Tooltip>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SidebarContent collapsed={collapsed} status={status} />
        </div>
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {drawer && (
          <>
            <motion.div
              className="fixed inset-0 z-50 bg-black/60 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDrawer(false)}
            />
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-white/[.08] bg-ink-2 lg:hidden"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.22, ease }}
            >
              <div className="flex h-14 items-center justify-between border-b border-white/[.07] pl-4 pr-2">
                <Logo />
                <button type="button" onClick={() => setDrawer(false)} aria-label="Close menu" className={btn.icon}>
                  <X size={16} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <SidebarContent collapsed={false} status={status} onNavigate={() => setDrawer(false)} />
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setDrawer(true)} onSearch={() => setSearch(true)} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      <CommandMenu open={search} onOpenChange={setSearch} />
    </div>
  );
}
