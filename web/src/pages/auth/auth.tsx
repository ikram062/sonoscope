import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleAlert, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { Waveform } from "../../components/waveform";
import { Eyebrow, Serif } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { btn } from "../../lib/styles";
import { demoWave } from "../../lib/sonoscope";
import { fadeUp, stagger } from "../../lib/motion";

const points = [
  "Six stems separated from any track",
  "4- and 8-bar loops cut on the downbeat",
  "Every loop you keep, saved to your library",
];

const PREVIEW = demoWave(4, 72);
const AFTER_AUTH = "/upload";

function AuthLayout({ title, body, children }: { title: ReactNode; body: string; children: ReactNode }) {
  return (
    <section className="container-page grid min-h-[calc(100vh-4rem)] items-center gap-12 py-12 lg:grid-cols-[1fr_auto] lg:gap-24">
      <motion.div variants={stagger(0.06)} className="hidden max-w-xl lg:block">
        <motion.div variants={fadeUp}>
          <Eyebrow>Sonoscope account</Eyebrow>
        </motion.div>
        <motion.h1 variants={fadeUp} className="mt-5 text-5xl font-medium leading-[1.02] tracking-[-.035em]">
          {title}
        </motion.h1>
        <motion.p variants={fadeUp} className="mt-5 max-w-md text-[17px] leading-7 text-paper/55">
          {body}
        </motion.p>
        <motion.ul variants={fadeUp} className="mt-8 space-y-3 text-sm text-paper/70">
          {points.map((p) => (
            <li key={p} className="flex items-center gap-3">
              <span className="grid size-5 place-items-center rounded-full bg-mint/12 text-mint">
                <Check size={12} strokeWidth={3} />
              </span>
              {p}
            </li>
          ))}
        </motion.ul>
        <motion.div variants={fadeUp} className="mt-12 max-w-lg">
          <Waveform compact bars={PREVIEW} start={38} end={62} duration={214} />
        </motion.div>
      </motion.div>
      <motion.div variants={fadeUp} className="flex w-full justify-center lg:w-[420px]">
        {children}
      </motion.div>
    </section>
  );
}

/* ---------- form parts ---------- */

function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-paper/85">{label}</span>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <span className="mt-1.5 block text-xs text-danger">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-xs text-paper/40">{hint}</span>
      ) : null}
    </label>
  );
}

const inputClass = (invalid: boolean) =>
  `h-11 w-full rounded-[10px] border bg-white/[.03] px-3.5 text-sm text-paper outline-none transition-colors placeholder:text-paper/30 focus:bg-white/[.05] ${invalid ? "border-danger/50 focus:border-danger/70" : "border-white/[.1] focus:border-white/30"}`;

function PasswordInput({
  value,
  onChange,
  invalid,
  autoComplete,
}: {
  value: string;
  onChange: (v: string) => void;
  invalid: boolean;
  autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? "text" : "password"}
        name="password"
        required
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass(invalid)} pr-11`}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "Hide password" : "Show password"}
        className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-paper/45 transition-colors hover:text-paper"
      >
        {show ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

function FormCard({
  title,
  body,
  error,
  busy,
  submit,
  onSubmit,
  footer,
  children,
}: {
  title: string;
  body: string;
  error: string | null;
  busy: boolean;
  submit: string;
  onSubmit: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
      className="glass w-full max-w-[420px] rounded-2xl p-7"
    >
      <h2 className="text-xl font-medium tracking-[-.02em]">{title}</h2>
      <p className="mt-1.5 text-sm text-paper/50">{body}</p>
      <AnimatePresence initial={false}>
        {error && (
          <motion.p
            role="alert"
            initial={{ opacity: 0, height: 0, marginTop: 0 }}
            animate={{ opacity: 1, height: "auto", marginTop: 20 }}
            exit={{ opacity: 0, height: 0, marginTop: 0 }}
            transition={{ duration: 0.2 }}
            className="flex items-start gap-2 overflow-hidden rounded-[10px] border border-danger/25 bg-danger/[.07] px-3.5 py-2.5 text-sm text-danger"
          >
            <CircleAlert size={15} className="mt-0.5 shrink-0" />
            {error}
          </motion.p>
        )}
      </AnimatePresence>
      <div className="mt-6 space-y-4">{children}</div>
      <button type="submit" disabled={busy} className={`${btn.primary} mt-6 w-full`}>
        {busy && <LoaderCircle size={16} className="animate-spin" />}
        {submit}
      </button>
      <p className="mt-5 text-center text-sm text-paper/50">{footer}</p>
    </form>
  );
}

/** Where to go after signing in: back to the page that asked, or Analyze. */
function useReturnTo() {
  const from = (useLocation().state as { from?: string } | null)?.from;
  return from && from.startsWith("/") && !from.startsWith("/sign-") ? from : AFTER_AUTH;
}

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/* ---------- pages ---------- */

export function SignInPage() {
  const { status, signIn } = useAuth();
  const navigate = useNavigate();
  const returnTo = useReturnTo();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === "signed-in" && !busy) return <Navigate to={returnTo} replace />;

  const submit = async () => {
    if (!isEmail(email.trim()) || !password) return setError("Enter your email and password.");
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
      navigate(returnTo, { replace: true });
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 401
          ? "That email and password don't match an account."
          : e instanceof Error
            ? e.message
            : "Sign-in failed. Try again.",
      );
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={
        <>
          Welcome <Serif>back.</Serif>
        </>
      }
      body="Sign in to analyze new tracks and pick up the loops you saved."
    >
      <FormCard
        title="Sign in to Sonoscope"
        body="Use the email and password for your account."
        error={error}
        busy={busy}
        submit="Sign in"
        onSubmit={submit}
        footer={
          <>
            New to Sonoscope?{" "}
            <Link to="/sign-up" state={{ from: returnTo }} className="text-paper underline-offset-4 hover:underline">
              Create an account
            </Link>
          </>
        }
      >
        <Field label="Email">
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass(false)}
          />
        </Field>
        <Field label="Password">
          <PasswordInput value={password} onChange={setPassword} invalid={false} autoComplete="current-password" />
        </Field>
      </FormCard>
    </AuthLayout>
  );
}

type SignUpErrors = Partial<Record<"username" | "email" | "password", string>>;

export function SignUpPage() {
  const { status, signUp } = useAuth();
  const navigate = useNavigate();
  const returnTo = useReturnTo();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fields, setFields] = useState<SignUpErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === "signed-in" && !busy) return <Navigate to={returnTo} replace />;

  const submit = async () => {
    const local: SignUpErrors = {};
    if (!username.trim()) local.username = "Choose a username.";
    if (!isEmail(email.trim())) local.email = "Enter a valid email address.";
    if (password.length < 6) local.password = "Use at least 6 characters.";
    setFields(local);
    setError(null);
    if (Object.keys(local).length) return;

    setBusy(true);
    try {
      await signUp(username.trim(), email.trim(), password);
      navigate(returnTo, { replace: true });
    } catch (e) {
      setBusy(false);
      if (!(e instanceof ApiError)) return setError("Sign-up failed. Try again.");
      if (e.message === "Email already used") return setFields({ email: "An account already uses this email." });
      if (e.message === "Username already used") return setFields({ username: "That username is taken." });
      if (e.errors) {
        const next: SignUpErrors = {};
        for (const [key, msgs] of Object.entries(e.errors)) {
          const name = key.split(".").pop();
          if (name === "username" || name === "email" || name === "password") next[name] = msgs[0];
        }
        if (Object.keys(next).length) return setFields(next);
      }
      setError(e.message);
    }
  };

  return (
    <AuthLayout
      title={
        <>
          Your next sample is already <Serif>in your music.</Serif>
        </>
      }
      body="Create a free account. Upload a track, pick a genre, and get the loop worth sampling with its stems ready to mix."
    >
      <FormCard
        title="Create your account"
        body="Free to start. It takes a few seconds."
        error={error}
        busy={busy}
        submit="Create account"
        onSubmit={submit}
        footer={
          <>
            Already have an account?{" "}
            <Link to="/sign-in" state={{ from: returnTo }} className="text-paper underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        }
      >
        <Field label="Username" error={fields.username}>
          <input
            name="username"
            required
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className={inputClass(!!fields.username)}
          />
        </Field>
        <Field label="Email" error={fields.email}>
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass(!!fields.email)}
          />
        </Field>
        <Field label="Password" error={fields.password} hint="At least 6 characters.">
          <PasswordInput
            value={password}
            onChange={setPassword}
            invalid={!!fields.password}
            autoComplete="new-password"
          />
        </Field>
      </FormCard>
    </AuthLayout>
  );
}
