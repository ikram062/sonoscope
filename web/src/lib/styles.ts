/** Shared class strings. Kept out of component files so fast refresh keeps working. */

const btnBase =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40";

export const btn = {
  primary: `${btnBase} h-10 bg-paper px-4 text-on-accent hover:bg-paper/85`,
  secondary: `${btnBase} h-10 border border-white/10 bg-white/[.03] px-4 text-paper/85 hover:bg-white/[.07] hover:text-paper`,
  ghost: `${btnBase} h-9 px-3 text-paper/60 hover:bg-white/[.06] hover:text-paper`,
  /** Square icon button without colours, for toggles that set their own. */
  iconBase: "grid size-8 shrink-0 place-items-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-40",
  icon: "grid size-8 shrink-0 place-items-center rounded-md text-paper/50 transition-colors hover:bg-white/[.07] hover:text-paper disabled:pointer-events-none disabled:opacity-40",
};
