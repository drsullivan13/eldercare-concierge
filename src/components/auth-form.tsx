"use client";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowLeft, CheckCircle2, Eye, EyeOff } from "lucide-react";
import shared from "./concierge/concierge.module.css";
import { ConciergeFrame } from "./concierge/frame";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { safeRelativeRedirect } from "@/lib/safe-redirect";
import {
  conciergeForgotPath,
  conciergeIntakePath,
  conciergeRecoveryPath,
  conciergeSendReturn,
} from "./concierge/paths";

const mismatch = "The passwords do not match.";
const subscribe = () => () => {};

const copy = {
  signup: {
    title: "Let’s take the first step.",
    description:
      "Create an account to keep your research and next steps in one place.",
    submit: "Create account",
  },
  login: {
    title: "Welcome back.",
    description: "Pick up where you left off.",
    submit: "Log in",
  },
  forgot: {
    title: "Forgot your password?",
    description: "Request a link to choose a new password.",
    submit: "Send reset link",
  },
  reset: {
    title: "Choose a new password.",
    description: "Use at least 10 characters for your new password.",
    submit: "Save new password",
  },
};

type AuthFormProps = {
  initialError?: string;
  initialEmail?: string;
} & (
  | { mode: "reset"; userId: string; next?: string }
  | { mode: "signup" | "login" | "forgot"; next?: string; userId?: never }
);

export function AuthForm({
  mode,
  initialError,
  initialEmail,
  next,
  userId,
}: AuthFormProps) {
  const router = useRouter();
  const signup = mode === "signup";
  const forgot = mode === "forgot";
  const reset = mode === "reset";
  const destination = safeRelativeRedirect(next);
  const conciergeSend = destination === conciergeSendReturn;
  const resetDestination = conciergeSend
    ? encodeURIComponent(conciergeRecoveryPath)
    : "/reset-password";
  const forgotPath = conciergeSend ? conciergeForgotPath : "/forgot-password";
  const loginPath = conciergeSend
    ? `/login?next=${encodeURIComponent(destination)}`
    : "/login";
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || "");
  const [sent, setSent] = useState(false);
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const configured = ACCOUNTS_ENABLED && isSupabaseConfigured();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !configured) return;
    setError("");
    if ((signup || reset) && password !== confirmation) {
      setError(mismatch);
      e.currentTarget
        .querySelector<HTMLInputElement>('[name="confirmation"]')
        ?.focus();
      return;
    }
    setBusy(true);
    try {
      const supabase = await createClient();
      if (forgot) {
        const { error } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          {
            redirectTo: `${window.location.origin}/auth/callback?next=${resetDestination}`,
          },
        );
        if (error && (!error.status || error.status >= 500)) throw error;
        setSent(true);
      } else if (reset) {
        const { data, error: userError } = await supabase.auth.getUser();
        if (userError || !data.user || data.user.id !== userId) {
          setError("Your reset session has expired. Request a new reset link.");
          return;
        }
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        setPassword("");
        setConfirmation("");
        setSent(true);
      } else if (signup) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { display_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(destination)}`,
          },
        });
        if (error) {
          if (
            error.code === "user_already_exists" ||
            error.code === "email_exists"
          ) {
            setSent(true);
            return;
          }
          throw error;
        }
        if (data.session) {
          router.push(destination);
          router.refresh();
        } else setSent(true);
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        router.push(destination);
        router.refresh();
      }
    } catch {
      setError(
        mode === "login"
          ? "We couldn’t sign you in. Check your email and password, then try again."
          : "We couldn’t complete that request. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  // Inside the concierge frame the page already has a <main> landmark.
  const page = (
    <div className="concierge-auth">
      <Link
        href={conciergeSend ? conciergeIntakePath : "/"}
        className={shared.back}
      >
        <ArrowLeft aria-hidden="true" size={16} />{" "}
        {conciergeSend ? "Back to your request" : "Back to Harbor"}
      </Link>
      <div className={`auth-card ${shared.panel}`}>
        <header>
          <h1>{mode === "login" ? "Sign in to Harbor" : copy[mode].title}</h1>
          <p>
            {conciergeSend && (mode === "login" || signup)
              ? "Harbor picks up your request as soon as you’re signed in."
              : mode === "login"
                ? "See your requests and their status."
                : copy[mode].description}
          </p>
        </header>
        {sent ? (
          <div className="confirmation" role="status">
            <CheckCircle2 aria-hidden="true" size={32} />
            <h2>{reset ? "Password updated" : "Check your email"}</h2>
            <p>
              {reset
                ? conciergeSend
                  ? "Your new password is saved. You can return to your request."
                  : "Your new password is saved. You can return to Harbor."
                : forgot
                  ? "If an account can receive a reset email at that address, a link will arrive shortly. Open it in this browser. Check your spam folder too."
                  : "If this address needs confirmation, an email will arrive shortly. Open the link in this browser. If you already have an account, sign in instead."}
            </p>
            <Link
              href={
                reset
                  ? destination
                  : `/login?next=${encodeURIComponent(destination)}`
              }
              className={shared.primary}
            >
              {reset
                ? conciergeSend
                  ? "Return to your request"
                  : "Back to Harbor"
                : "Back to sign in"}
            </Link>
          </div>
        ) : (
          <>
            <form className={shared.stack} method="post" onSubmit={submit}>
              {signup && (
                <label>
                  Your first name
                  <input
                    name="name"
                    autoComplete="given-name"
                    required
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="First name"
                  />
                </label>
              )}
              {!reset && (
                <label>
                  Email address
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
              )}
              {!forgot && (
                <label>
                  {reset ? "New password" : "Password"}
                  <span className="password-field">
                    <input
                      type={visible ? "text" : "password"}
                      name="password"
                      autoComplete={
                        signup || reset ? "new-password" : "current-password"
                      }
                      required
                      minLength={signup || reset ? 10 : 1}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        signup || reset
                          ? "At least 10 characters"
                          : "Your password"
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setVisible(!visible)}
                      aria-label={visible ? "Hide password" : "Show password"}
                    >
                      {visible ? (
                        <EyeOff aria-hidden="true" size={18} />
                      ) : (
                        <Eye aria-hidden="true" size={18} />
                      )}
                    </button>
                  </span>
                </label>
              )}
              {(signup || reset) && (
                <label>
                  Confirm new password
                  <input
                    type="password"
                    name="confirmation"
                    aria-invalid={error === mismatch}
                    aria-describedby={
                      error === mismatch ? "auth-error" : undefined
                    }
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={128}
                    value={confirmation}
                    onChange={(e) => {
                      setConfirmation(e.target.value);
                      if (error === mismatch) setError("");
                    }}
                  />
                </label>
              )}
              {error && (
                <div role="alert" id="auth-error" className={shared.error}>
                  {error}
                </div>
              )}
              {!configured && (
                <div role="status" className={shared.muted}>
                  Account access is temporarily unavailable.
                </div>
              )}
              <button
                className={shared.primary}
                disabled={!hydrated || busy || !configured}
              >
                {busy ? "Connecting…" : copy[mode].submit}
                <ArrowRight aria-hidden="true" size={17} />
              </button>
            </form>
            {mode === "login" && (
              <p className="auth-switch">
                <Link href={forgotPath}>Forgot your password?</Link>
              </p>
            )}
            {reset ? (
              <p className="auth-switch">
                <Link href={forgotPath}>Request a new reset link</Link>
              </p>
            ) : forgot ? (
              <p className="auth-switch">
                <Link href={loginPath}>Back to sign in</Link>
              </p>
            ) : (
              <p className="auth-switch">
                {signup ? "Already have an account?" : "New to Harbor?"}{" "}
                <Link
                  href={`${signup ? "/login" : "/signup"}?next=${encodeURIComponent(destination)}`}
                >
                  {signup ? "Log in" : "Create an account"}
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
  return <ConciergeFrame>{page}</ConciergeFrame>;
}
