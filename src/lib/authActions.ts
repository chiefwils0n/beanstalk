"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "./db";
import {
  changePassword,
  endOtherSessions,
  endSession,
  finishSetup,
  finishSignIn,
  PENDING_MS,
  replaceRecoveryCodes,
  SESSION_MS,
  setupPassword,
  startSignIn,
  verifySession,
} from "./authCore";
import { requireSession, requireVerified, setAuthCookie } from "./auth";
import { LOGIN_COOKIE, SESSION_COOKIE } from "./authCookies";
import { safeNext } from "./authPaths";

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");
const userAgent = async () => (await headers()).get("user-agent")?.slice(0, 300) ?? null;

export type FormState = { error?: string; done?: boolean; recoveryCodes?: string[] };

// ----------------------------------------------- open to anyone (pre sign-in)

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const token = await startSignIn(prisma, text(formData, "email"), text(formData, "password"), await userAgent());
  if (!token) {
    return { error: "That email and password didn't work. After 5 wrong tries, sign-in pauses for 15 minutes." };
  }
  await setAuthCookie(LOGIN_COOKIE, token, PENDING_MS);
  redirect(`/login?next=${encodeURIComponent(safeNext(text(formData, "next")))}`);
}

export async function signInCodeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const jar = await cookies();
  const result = await finishSignIn(prisma, jar.get(LOGIN_COOKIE)?.value, text(formData, "code"));
  if (result.expired) {
    jar.delete(LOGIN_COOKIE);
    redirect("/login?expired=1");
  }
  if (!result.token) return { error: result.error };
  jar.delete(LOGIN_COOKIE);
  await setAuthCookie(SESSION_COOKIE, result.token, SESSION_MS);
  redirect(safeNext(text(formData, "next")));
}

/** Back out of the code step. */
export async function cancelSignInAction() {
  const jar = await cookies();
  await endSession(prisma, jar.get(LOGIN_COOKIE)?.value);
  jar.delete(LOGIN_COOKIE);
  redirect("/login");
}

export async function setupPasswordAction(token: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const password = text(formData, "password");
  if (password !== text(formData, "confirm")) return { error: "The two passwords don't match." };
  const result = await setupPassword(prisma, token, password);
  if (result.error) return result;
  redirect(`/setup/${encodeURIComponent(token)}`);
}

export async function finishSetupAction(token: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const result = await finishSetup(prisma, token, text(formData, "code"), await userAgent());
  if (!result.token) return { error: result.error };
  await setAuthCookie(SESSION_COOKIE, result.token, SESSION_MS);
  return { recoveryCodes: result.recoveryCodes };
}

export async function logoutAction() {
  const jar = await cookies();
  await endSession(prisma, jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

// ------------------------------------------------------------ signed-in users

export async function verifyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();
  const result = await verifySession(prisma, session, text(formData, "code"));
  if (result.error) return result;
  redirect(safeNext(text(formData, "next")));
}

const ACCOUNT = "/settings/account";

export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireVerified(ACCOUNT);
  const next = text(formData, "password");
  if (next !== text(formData, "confirm")) return { error: "The two new passwords don't match." };
  const result = await changePassword(prisma, session, text(formData, "current"), next);
  if (result.error) return result;
  revalidatePath(ACCOUNT);
  return { done: true };
}

export async function replaceRecoveryCodesAction(): Promise<FormState> {
  const session = await requireVerified(ACCOUNT);
  const recoveryCodes = await replaceRecoveryCodes(prisma, session.userId);
  revalidatePath(ACCOUNT);
  return { recoveryCodes };
}

export async function signOutOthersAction() {
  await endOtherSessions(prisma, await requireSession());
  revalidatePath(ACCOUNT);
}
