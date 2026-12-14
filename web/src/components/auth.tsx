import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Divider from "@mui/material/Divider";
import { AudioLines, CreditCard, Library, LogOut, Plus, SlidersHorizontal, Sparkles, UserRound } from "lucide-react";
import { api, ApiError, session, type Tokens } from "../lib/api";
import { AuthContext, useAccount, useAuth, type AuthState, type User } from "../lib/auth-context";
import { btn } from "../lib/styles";
import { useBilling } from "../lib/billing-api";
import { PlanTag } from "./plans";
import { identify, resetIdentity, track } from "../lib/analytics";

type AuthResponse = { tokens: Tokens; user: User };

/** Session state from the API's own auth (server/src/routes/auth.route.ts). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>(() => (session.get() ? "loading" : "signed-out"));

  // Restore the session on load.
  useEffect(() => {
    if (!session.get()) return;
    api<User>("/auth")
      .then((u) => {
        setUser(u);
        setStatus("signed-in");
        identify(u.id);
      })
      .catch((e: unknown) => {
        // A rejected token ends the session; a server that's down doesn't.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) session.set(null);
        setStatus("signed-out");
      });
  }, []);

  // Signed out elsewhere (failed refresh, another tab's sign-out handled on reload).
  useEffect(
    () =>
      session.subscribe((tokens) => {
        if (tokens) return;
        setUser(null);
        setStatus("signed-out");
      }),
    [],
  );

  const accept = useCallback((d: AuthResponse, how: "signed_in" | "signed_up") => {
    session.set(d.tokens);
    setUser(d.user);
    setStatus("signed-in");
    identify(d.user.id);
    track(how);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      signIn: async (email, password) =>
        accept(
          await api<AuthResponse>("/auth/login", { method: "POST", body: { email, password }, auth: false }),
          "signed_in",
        ),
      signUp: async (username, email, password) =>
        accept(
          await api<AuthResponse>("/auth/register", {
            method: "POST",
            body: { username, email, password },
            auth: false,
          }),
          "signed_up",
        ),
      signOut: () => {
        session.set(null);
        resetIdentity();
      },
    }),
    [status, user, accept],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Pages that need an account: signed-out visitors go to sign in, then come back. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <div className="min-h-[60vh]" />;
  if (status === "signed-out") {
    // A page animating out keeps its old location: don't let it redirect (e.g. after signing out).
    if (location.pathname !== window.location.pathname) return null;
    return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

function NewAnalysis() {
  return (
    <Link to="/upload" className={`${btn.primary} h-9 px-3.5`}>
      <Plus size={15} strokeWidth={2.25} />
      <span className="hidden sm:inline">New analysis</span>
    </Link>
  );
}

/** Right side of the header: sign in / get started, or the account menu. */
export function AccountActions() {
  const { status } = useAuth();
  if (status === "loading") return <span aria-hidden className="h-9 w-40 rounded-[10px] bg-white/[.04]" />;
  if (status === "signed-out")
    return (
      <>
        <Link to="/pricing" className={`${btn.ghost} h-9 max-sm:hidden`}>
          Pricing
        </Link>
        <Link to="/sign-in" className={`${btn.ghost} h-9`}>
          Sign in
        </Link>
        {/* No room on phones; the sign-in page links to sign-up. */}
        <Link to="/sign-up" className={`${btn.primary} h-9 px-3.5 max-sm:hidden`}>
          Get started
        </Link>
      </>
    );
  return (
    <>
      <UpgradeLink />
      <NewAnalysis />
      <AccountMenu />
    </>
  );
}

/** On the free plan: a quiet way to the plans. */
function UpgradeLink() {
  const { billing } = useBilling();
  const { pathname } = useLocation();
  // Nothing to buy while payments are off.
  if (billing?.plan !== "FREE" || billing.mode === "off" || pathname.startsWith("/pricing")) return null;
  return (
    <Link to="/pricing" className={`${btn.ghost} h-9 px-3 max-md:hidden`}>
      <Sparkles size={14} className="text-orchid" />
      Upgrade
    </Link>
  );
}

/** The user's initial on a quiet disc. */
export function Avatar({ size = 32 }: { size?: number }) {
  const { initials } = useAccount();
  return (
    <span
      aria-hidden
      className="grid place-items-center rounded-full border border-white/[.12] bg-gradient-to-b from-white/[.14] to-white/[.04] font-medium text-paper/90"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {initials}
    </span>
  );
}

const menuLinks = [
  { to: "/account/sounds", label: "My sounds", icon: AudioLines },
  { to: "/library", label: "Saved loops", icon: Library },
  { to: "/account/plan", label: "Plan & billing", icon: CreditCard },
  { to: "/account/preferences", label: "Preferences", icon: SlidersHorizontal },
  { to: "/account/profile", label: "Profile", icon: UserRound },
];

/** Avatar button in the header, opening the account menu. */
function AccountMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const { name, email } = useAccount();
  const plan = useBilling().billing?.plan;
  const go = (to: string) => {
    setAnchor(null);
    navigate(to);
  };
  return (
    <>
      <button
        type="button"
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        className="rounded-full transition-opacity hover:opacity-85"
      >
        <Avatar size={34} />
      </button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { minWidth: 248 } } }}
      >
        <div className="flex items-center gap-3 px-3 pb-3 pt-1.5">
          <Avatar size={36} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-paper">{name}</p>
            <p className="truncate text-xs text-paper/50">{email}</p>
            {plan && <PlanTag plan={plan} className="mt-1.5" />}
          </div>
        </div>
        <Divider sx={{ my: 0.5 }} />
        {menuLinks.map(({ to, label, icon: Icon }) => (
          <MenuItem key={to} onClick={() => go(to)}>
            <Icon size={15} className="text-paper/55" />
            {label}
          </MenuItem>
        ))}
        <Divider sx={{ my: 0.5 }} />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            signOut();
            navigate("/");
          }}
        >
          <LogOut size={15} className="text-paper/55" />
          Sign out
        </MenuItem>
      </Menu>
    </>
  );
}
