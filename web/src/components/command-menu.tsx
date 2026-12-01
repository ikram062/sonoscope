import { useEffect, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Command } from "cmdk";
import { CornerDownLeft, House, Library as LibraryIcon, Search, Sparkles, Split } from "lucide-react";
import { fakeLibrary } from "../lib/sonoscope";

/** ⌘K / Ctrl+K palette: jump to any page or saved loop. */
export function CommandMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search Sonoscope"
      overlayClassName="fixed inset-0 z-[80] bg-black/60 backdrop-blur-[2px]"
      contentClassName="fixed left-1/2 top-[18vh] z-[90] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-white/10 bg-ink-3 shadow-[0_30px_80px_rgba(0,0,0,.6)]"
    >
      <div className="flex items-center gap-2.5 border-b border-white/[.08] px-4">
        <Search size={16} className="shrink-0 text-paper/45" />
        <Command.Input
          autoFocus
          placeholder="Search pages and loops…"
          className="h-12 w-full bg-transparent text-sm text-paper outline-none placeholder:text-paper/35"
        />
        <kbd className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-paper/45">esc</kbd>
      </div>
      <Command.List className="max-h-[22rem] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-8 text-center text-sm text-paper/45">No results.</Command.Empty>

        <Group heading="Go to">
          <Item icon={<House size={15} />} onSelect={() => go("/")}>
            Home
          </Item>
          <Item icon={<Split size={15} />} onSelect={() => go("/stems")} hint="Split a song into six stems">
            Stem Separator
          </Item>
          <Item icon={<Sparkles size={15} />} onSelect={() => go("/upload")} hint="Find the best loop in a song">
            AI Sample Finder
          </Item>
          <Item icon={<LibraryIcon size={15} />} onSelect={() => go("/library")}>
            Library
          </Item>
        </Group>

        <Group heading="Saved loops">
          {fakeLibrary.map((l) => (
            <Item
              key={l.id}
              value={`${l.title} ${l.genre} ${l.musicalKey}`}
              icon={<span className="size-2 rounded-full" style={{ background: l.color }} />}
              onSelect={() => go(`/result/${l.id}`)}
              hint={`${l.genre} · ${l.bpm} BPM · ${l.musicalKey}`}
            >
              {l.title}
            </Item>
          ))}
        </Group>
      </Command.List>
    </Command.Dialog>
  );
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="mb-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-paper/40"
    >
      {children}
    </Command.Group>
  );
}

function Item({
  icon,
  children,
  hint,
  value,
  onSelect,
}: {
  icon: ReactNode;
  children: ReactNode;
  hint?: string;
  value?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="group flex h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 text-sm text-paper/75 data-[selected=true]:bg-white/[.07] data-[selected=true]:text-paper"
    >
      <span className="grid size-5 place-items-center text-paper/50 group-data-[selected=true]:text-paper">{icon}</span>
      <span className="flex-1 truncate">{children}</span>
      {hint && <span className="hidden truncate text-xs text-paper/35 sm:block">{hint}</span>}
      <CornerDownLeft size={13} className="text-paper/30 opacity-0 group-data-[selected=true]:opacity-100" />
    </Command.Item>
  );
}
