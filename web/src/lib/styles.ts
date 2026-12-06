/** Shared class strings. Kept out of component files so fast refresh keeps working. */

const btnBase =
  "relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40";

export const btn = {
  /** Paper on ink: the one main action on a screen. */
  primary: `${btnBase} h-11 bg-paper px-5 text-on-accent hover:bg-white active:bg-paper/90`,
  /** Outlined: the alternative next to a primary. */
  secondary: `${btnBase} h-11 border border-white/[.12] bg-white/[.03] px-5 text-paper/85 hover:border-white/20 hover:bg-white/[.07] hover:text-paper`,
  /** Text only: low-emphasis actions. */
  ghost: `${btnBase} h-10 px-3.5 text-paper/60 hover:bg-white/[.06] hover:text-paper`,
};
