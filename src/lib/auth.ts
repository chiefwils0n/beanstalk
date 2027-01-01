import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { authRequired, readSession, recentlyVerified } from "./authCore";
import { LOGIN_COOKIE, SESSION_COOKIE } from "./authCookies";
import { safeNext } from "./authPaths";

// Ties sign-in (authCore.ts) to the current request. Every page, server action
// and API route must go through requireUser() or a helper that calls it: the
// proxy turns visitors away at the door, but server actions can be posted to
// any address, including the public sign-in page.

export const authEnabled = cache(() => authRequired(prisma));

export const currentSession = cache(async () =>
  readSession(prisma, (await cookies()).get(SESSION_COOKIE)?.value)
);

/** The signed-in user; sends anyone else to the sign-in page. Null only while logins are off. */
export async function requireUser() {
  const session = await currentSession();
  if (session) return session.user;
  if (await authEnabled()) redirect("/login");
  return null;
}

export async function requireSession() {
  const session = await currentSession();
  if (!session) redirect("/login");
  return session;
}

/** Who to name in the audit log. Takes the caller's transaction so it can run inside one. */
export async function currentActor(db: Prisma.TransactionClient) {
  const session = await readSession(db, (await cookies()).get(SESSION_COOKIE)?.value);
  return { userId: session?.userId ?? null, userName: session?.user.name ?? null };
}

/** Whether sensitive details may be shown: a code was entered recently, or logins are off. */
export async function mayViewSensitive(): Promise<boolean> {
  const session = await currentSession();
  return session ? recentlyVerified(session) : !(await authEnabled());
}

/** For pages and actions: ask for a code unless one was entered recently. */
export async function requireVerified(returnTo: string) {
  const session = await requireSession();
  if (!recentlyVerified(session)) redirect(verifyUrl(returnTo));
  return session;
}

const verifyUrl = (returnTo: string) => `/verify?next=${encodeURIComponent(safeNext(returnTo))}`;

/**
 * For downloads holding sensitive data: a redirect to the code prompt, or null
 * to go ahead. Returns to the page the link was on, where it can be clicked again.
 */
export async function verifiedDownload(fallback: string): Promise<Response | null> {
  await requireUser();
  if (await mayViewSensitive()) return null;
  const head = await headers();
  const referer = head.get("referer");
  let from = fallback;
  if (referer && URL.canParse(referer)) {
    const page = new URL(referer);
    if (page.host === head.get("host")) from = page.pathname + page.search;
  }
  return new Response(null, { status: 303, headers: { Location: verifyUrl(from), "Cache-Control": "no-store" } });
}

/** Cookies are marked Secure whenever the browser reached us over HTTPS. */
async function cookieOptions(maxAgeMs: number) {
  const secure = (await headers()).get("x-forwarded-proto")?.split(",")[0].trim() === "https";
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/", maxAge: Math.floor(maxAgeMs / 1000) };
}

export async function setAuthCookie(name: typeof SESSION_COOKIE | typeof LOGIN_COOKIE, token: string, maxAgeMs: number) {
  (await cookies()).set(name, token, await cookieOptions(maxAgeMs));
}
