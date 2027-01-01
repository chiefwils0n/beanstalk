"use client";

import { useActionState, useState } from "react";
import {
  changePasswordAction,
  finishSetupAction,
  replaceRecoveryCodesAction,
  setupPasswordAction,
  signInAction,
  signInCodeAction,
  verifyAction,
  type FormState,
} from "../lib/authActions";

const START: FormState = {};
const MUTED = "text-sm text-zinc-500 dark:text-zinc-400";

function FormError({ message }: { message?: string }) {
  return (
    <p role="alert" className="text-sm text-red-600 empty:hidden dark:text-red-400">
      {message}
    </p>
  );
}

function PasswordField({
  name,
  label,
  autoComplete,
  hint,
  autoFocus,
}: {
  name: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  hint?: string;
  autoFocus?: boolean;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      <input
        id={name}
        name={name}
        type="password"
        required
        autoFocus={autoFocus}
        autoComplete={autoComplete}
        className="input"
      />
      {hint && <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>}
    </div>
  );
}

function CodeField({ recovery = false }: { recovery?: boolean }) {
  return (
    <div>
      <label className="label" htmlFor="code">
        {recovery ? "Recovery code" : "6-digit code"}
      </label>
      <input
        key={recovery ? "recovery" : "app"}
        id="code"
        name="code"
        required
        autoFocus
        autoComplete={recovery ? "off" : "one-time-code"}
        inputMode={recovery ? "text" : "numeric"}
        placeholder={recovery ? "ABCDE-23456" : "123456"}
        className="input text-center font-mono text-lg tracking-widest"
      />
    </div>
  );
}

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInAction, START);
  const [email, setEmail] = useState("");
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoFocus
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="input"
        />
      </div>
      <PasswordField name="password" label="Password" autoComplete="current-password" />
      <FormError message={state.error} />
      <button className="btn btn-primary justify-center" disabled={pending}>
        {pending ? "Checking…" : "Continue"}
      </button>
    </form>
  );
}

/** Asks for an app code or a recovery code: to finish signing in, or to unlock a sensitive step. */
export function CodeForm({ next, purpose }: { next: string; purpose: "sign-in" | "verify" }) {
  const [state, action, pending] = useActionState(purpose === "sign-in" ? signInCodeAction : verifyAction, START);
  const [recovery, setRecovery] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <p className={MUTED}>
        {recovery
          ? "Enter one of the recovery codes you saved. Each works once."
          : "Open your authenticator app and enter the code for Beanstalk."}
      </p>
      <CodeField recovery={recovery} />
      <FormError message={state.error} />
      <button className="btn btn-primary justify-center" disabled={pending}>
        {pending ? "Checking…" : purpose === "sign-in" ? "Sign in" : "Continue"}
      </button>
      <button
        type="button"
        className="text-sm text-zinc-500 underline dark:text-zinc-400"
        onClick={() => setRecovery(!recovery)}
      >
        {recovery ? "Use the authenticator app instead" : "Lost your phone? Use a recovery code"}
      </button>
    </form>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const save = () => {
    const url = URL.createObjectURL(
      new Blob([`Beanstalk recovery codes (each works once)\n\n${codes.join("\n")}\n`], { type: "text/plain" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "beanstalk-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <p className={MUTED}>
        If you lose your phone, each of these signs you in once. Keep them somewhere other than your phone, such as a
        password manager. You won&apos;t see them again.
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-zinc-100 p-3 text-center font-mono text-sm dark:bg-zinc-800">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="btn btn-sm" onClick={save}>
          Save as a file
        </button>
      </div>
    </>
  );
}

export type SetupStep =
  | { name: "expired" }
  | { name: "password"; email: string }
  | { name: "scan"; email: string; secret: string; qr: { size: number; path: string } };

/**
 * First-time setup. Finishing uses up the link, so the page behind this form
 * becomes "expired" while the recovery codes are on screen: they take priority.
 */
export function SetupForm({ token, step }: { token: string; step: SetupStep }) {
  const [passwordState, passwordAction, savingPassword] = useActionState(setupPasswordAction.bind(null, token), START);
  const [codeState, codeAction, checkingCode] = useActionState(finishSetupAction.bind(null, token), START);

  if (codeState.recoveryCodes) {
    return (
      <>
        <h1 className="font-semibold">Save your recovery codes</h1>
        <RecoveryCodes codes={codeState.recoveryCodes} />
        {/* A full page load, so the app comes back with its sidebar. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="btn btn-primary justify-center">
          I&apos;ve saved my codes
        </a>
      </>
    );
  }
  if (step.name === "expired") {
    return (
      <>
        <h1 className="font-semibold">This setup link has expired</h1>
        <p className={MUTED}>
          Links last an hour and work once. Ask an owner for a new one. If you&apos;re the owner, run{" "}
          <code className="font-mono">npm run user -- reset</code> with your email address on the computer that runs
          Beanstalk.
        </p>
      </>
    );
  }
  if (step.name === "password") {
    return (
      <form action={passwordAction} className="flex flex-col gap-4">
        <h1 className="font-semibold">Choose your password</h1>
        {/* Lets a password manager save it under the right name. */}
        <input type="email" autoComplete="username" readOnly value={step.email} className="input" aria-label="Email" />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="new-password"
          hint="At least 12 characters. A few random words work well."
          autoFocus
        />
        <PasswordField name="confirm" label="Password again" autoComplete="new-password" />
        <FormError message={passwordState.error} />
        <button className="btn btn-primary justify-center" disabled={savingPassword}>
          {savingPassword ? "Saving…" : "Continue"}
        </button>
      </form>
    );
  }
  return (
    <form action={codeAction} className="flex flex-col gap-4">
      <h1 className="font-semibold">Protect your account</h1>
      <p className={MUTED}>Scan this with your authenticator app, then enter the code it shows.</p>
      <svg
        role="img"
        aria-label="QR code for your authenticator app"
        viewBox={`0 0 ${step.qr.size} ${step.qr.size}`}
        shapeRendering="crispEdges"
        className="mx-auto h-48 w-48 rounded-lg bg-white"
      >
        <path d={step.qr.path} fill="#000" />
      </svg>
      <details className={MUTED}>
        <summary className="cursor-pointer">Can&apos;t scan it?</summary>
        <p className="mt-1">Add an account in the app by hand, using this key:</p>
        <p className="mt-1 font-mono break-all select-all">{step.secret.match(/.{1,4}/g)?.join(" ")}</p>
      </details>
      <CodeField />
      <FormError message={codeState.error} />
      <button className="btn btn-primary justify-center" disabled={checkingCode}>
        {checkingCode ? "Checking…" : "Turn on"}
      </button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, START);
  return (
    <form action={action} className="flex max-w-sm flex-col gap-3">
      <PasswordField name="current" label="Current password" autoComplete="current-password" />
      <PasswordField name="password" label="New password" autoComplete="new-password" hint="At least 12 characters." />
      <PasswordField name="confirm" label="New password again" autoComplete="new-password" />
      <FormError message={state.error} />
      {state.done && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Password changed. Your other devices have been signed out.
        </p>
      )}
      <button className="btn self-start" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}

export function ReplaceCodesForm() {
  const [state, action, pending] = useActionState(replaceRecoveryCodesAction, START);
  if (state.recoveryCodes) return <RecoveryCodes codes={state.recoveryCodes} />;
  return (
    <form action={action}>
      <button
        className="btn"
        disabled={pending}
        onClick={(e) => {
          if (!confirm("Replace your recovery codes? The old ones will stop working.")) e.preventDefault();
        }}
      >
        Replace codes
      </button>
    </form>
  );
}
