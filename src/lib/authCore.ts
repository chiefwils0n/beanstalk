import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Prisma, PrismaClient, User } from "@prisma/client";
import { openSecret, sealSecret } from "./authKey";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { matchTotp, newTotpSecret } from "./totp";

// Users, sign-in and sessions, with no knowledge of cookies or requests (see
// auth.ts for those). Everything takes the database, so it can be tested alone.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 15 * MINUTE;
/** Time allowed between the password step and the code step. */
export const PENDING_MS = 10 * MINUTE;
/** A session ends after this long unused… */
export const IDLE_MS = 7 * DAY;
/** …and after this long regardless. */
export const SESSION_MS = 30 * DAY;
/** How long a code entry covers sensitive steps. */
export const VERIFIED_MS = 10 * MINUTE;
export const SETUP_MS = 60 * MINUTE;
/** Only record activity this often, so reading pages doesn't write constantly. */
const TOUCH_MS = 5 * MINUTE;

export const RECOVERY_CODE_COUNT = 10;
// No 0/O, 1/I/L: these get copied by hand.
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const LOCKED_MESSAGE = "Too many wrong tries. Wait 15 minutes, then try again.";
const WRONG_CODE = "That code didn't work. Each code works once, so wait for the next one if you just used it.";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const newToken = () => randomBytes(32).toString("base64url");
const ago = (ms: number) => new Date(Date.now() - ms);
const fromNow = (ms: number) => new Date(Date.now() + ms);

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Whether signing in is required: once anyone has finished setup, or if the old AUTH_PASSWORD is still set. */
export async function authRequired(db: PrismaClient): Promise<boolean> {
  if (process.env.AUTH_PASSWORD) return true;
  return (await db.user.count({ where: { activatedAt: { not: null } } })) > 0;
}

// ------------------------------------------------------------ wrong guesses

/**
 * Count an attempt before checking it, so a burst of parallel guesses can't
 * outrun the limit. False means the account is paused.
 */
async function reserveAttempt(db: PrismaClient, userId: string): Promise<boolean> {
  await db.user.updateMany({
    where: { id: userId, lockedUntil: { lte: new Date() } },
    data: { failedAttempts: 0, lockedUntil: null },
  });
  const { count } = await db.user.updateMany({
    where: { id: userId, lockedUntil: null, failedAttempts: { lt: MAX_ATTEMPTS } },
    data: { failedAttempts: { increment: 1 } },
  });
  if (count === 1) return true;
  await lockIfExhausted(db, userId);
  return false;
}

async function lockIfExhausted(db: PrismaClient, userId: string): Promise<boolean> {
  await db.user.updateMany({
    where: { id: userId, lockedUntil: null, failedAttempts: { gte: MAX_ATTEMPTS } },
    data: { lockedUntil: fromNow(LOCK_MS) },
  });
  const user = await db.user.findUnique({ where: { id: userId }, select: { lockedUntil: true } });
  return !!user?.lockedUntil;
}

/** A right password alone un-counts only itself, so it can't be used to reset the count between code guesses. */
async function releaseAttempt(db: PrismaClient, userId: string) {
  await db.user.updateMany({
    where: { id: userId, failedAttempts: { gt: 0 } },
    data: { failedAttempts: { decrement: 1 } },
  });
}

async function clearAttempts(db: PrismaClient, userId: string) {
  await db.user.update({ where: { id: userId }, data: { failedAttempts: 0, lockedUntil: null } });
}

// -------------------------------------------------------------------- codes

const normalizeRecoveryCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Check an app code or a recovery code, using it up. */
async function consumeSecondFactor(db: PrismaClient, user: User, input: string): Promise<boolean> {
  const digits = input.replace(/\s/g, "");
  if (/^\d{6}$/.test(digits)) {
    if (!user.totpSecret || !user.totpEnabledAt) return false;
    const step = matchTotp(openSecret(user.totpSecret), digits, Date.now());
    if (step === null) return false;
    const { count } = await db.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }
  const code = normalizeRecoveryCode(input);
  if (code.length !== 10) return false;
  const { count } = await db.recoveryCode.updateMany({
    where: { userId: user.id, codeHash: hashToken(code), usedAt: null },
    data: { usedAt: new Date() },
  });
  return count === 1;
}

async function checkCode(db: PrismaClient, user: User, input: string): Promise<{ error?: string }> {
  if (!(await reserveAttempt(db, user.id))) return { error: LOCKED_MESSAGE };
  if (!(await consumeSecondFactor(db, user, input))) {
    return { error: (await lockIfExhausted(db, user.id)) ? LOCKED_MESSAGE : WRONG_CODE };
  }
  await clearAttempts(db, user.id);
  return {};
}

/** Replace a user's recovery codes. The new ones are returned once and only their hashes kept. */
export async function replaceRecoveryCodes(db: PrismaClient, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    Array.from({ length: 10 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("")
  );
  await db.$transaction([
    db.recoveryCode.deleteMany({ where: { userId } }),
    db.recoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: hashToken(code) })) }),
  ]);
  return codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);
}

// ------------------------------------------------------------------ sign-in

/** Step 1. Returns a token for step 2, or null: the caller never says which part was wrong. */
export async function startSignIn(
  db: PrismaClient,
  email: string,
  password: string,
  userAgent: string | null
): Promise<string | null> {
  const user = await db.user.findUnique({ where: { email: normalizeEmail(email) } });
  if (!user?.passwordHash || !user.totpEnabledAt || !(await reserveAttempt(db, user.id))) {
    await verifyPassword(password, null);
    return null;
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    await lockIfExhausted(db, user.id);
    return null;
  }
  await releaseAttempt(db, user.id);
  await db.session.deleteMany({
    where: { OR: [{ expiresAt: { lte: new Date() } }, { lastSeenAt: { lte: ago(IDLE_MS) } }] },
  });
  const token = newToken();
  await db.session.create({
    data: { id: hashToken(token), userId: user.id, pending: true, userAgent, expiresAt: fromNow(PENDING_MS) },
  });
  return token;
}

export async function findPending(db: PrismaClient, token: string | undefined) {
  if (!token) return null;
  return db.session.findFirst({
    where: { id: hashToken(token), pending: true, expiresAt: { gt: new Date() } },
    include: { user: true },
  });
}

/** Step 2. Trades the step-1 token and a code for a signed-in session. */
export async function finishSignIn(
  db: PrismaClient,
  pendingToken: string | undefined,
  code: string
): Promise<{ token?: string; error?: string; expired?: boolean }> {
  const pending = await findPending(db, pendingToken);
  if (!pending) return { expired: true };
  const result = await checkCode(db, pending.user, code);
  if (result.error) return result;
  await db.session.deleteMany({ where: { id: pending.id } });
  return { token: await createSession(db, pending.userId, pending.userAgent) };
}

// ----------------------------------------------------------------- sessions

async function createSession(db: PrismaClient, userId: string, userAgent: string | null): Promise<string> {
  const token = newToken();
  await db.session.create({
    data: { id: hashToken(token), userId, userAgent, verifiedAt: new Date(), expiresAt: fromNow(SESSION_MS) },
  });
  return token;
}

export async function readSession(db: PrismaClient | Prisma.TransactionClient, token: string | undefined) {
  if (!token) return null;
  const session = await db.session.findFirst({
    where: {
      id: hashToken(token),
      pending: false,
      expiresAt: { gt: new Date() },
      lastSeenAt: { gt: ago(IDLE_MS) },
    },
    include: { user: true },
  });
  return session;
}

/** Note that a session is in use. Separate from reading it, which must be safe inside a transaction. */
export async function touchSession(db: PrismaClient, session: { id: string; lastSeenAt: Date }) {
  if (session.lastSeenAt > ago(TOUCH_MS)) return;
  await db.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
}

export function recentlyVerified(session: { verifiedAt: Date | null }): boolean {
  return !!session.verifiedAt && session.verifiedAt > ago(VERIFIED_MS);
}

/** Re-enter a code, to unlock sensitive steps for a while. */
export async function verifySession(
  db: PrismaClient,
  session: { id: string; user: User },
  code: string
): Promise<{ error?: string }> {
  const result = await checkCode(db, session.user, code);
  if (!result.error) await db.session.updateMany({ where: { id: session.id }, data: { verifiedAt: new Date() } });
  return result;
}

export async function endSession(db: PrismaClient, token: string | undefined) {
  if (token) await db.session.deleteMany({ where: { id: hashToken(token) } });
}

export async function endOtherSessions(db: PrismaClient, session: { id: string; userId: string }) {
  await db.session.deleteMany({ where: { userId: session.userId, id: { not: session.id } } });
}

/** Change a password, signing out every other device. */
export async function changePassword(
  db: PrismaClient,
  session: { id: string; userId: string; user: User },
  current: string,
  next: string
): Promise<{ error?: string }> {
  const problem = passwordProblem(next, session.user.email);
  if (problem) return { error: problem };
  if (!(await reserveAttempt(db, session.userId))) return { error: LOCKED_MESSAGE };
  if (!(await verifyPassword(current, session.user.passwordHash))) {
    return {
      error: (await lockIfExhausted(db, session.userId)) ? LOCKED_MESSAGE : "Your current password isn't right.",
    };
  }
  await releaseAttempt(db, session.userId);
  await db.user.update({ where: { id: session.userId }, data: { passwordHash: await hashPassword(next) } });
  await endOtherSessions(db, session);
  return {};
}

// -------------------------------------------------------------------- setup

/** Add a user and return the one-time setup token. */
export async function createUser(
  db: PrismaClient,
  email: string,
  name: string,
  { owner = false }: { owner?: boolean } = {}
): Promise<string> {
  const token = newToken();
  await db.user.create({
    data: {
      email: normalizeEmail(email),
      name: name.trim(),
      owner,
      setupTokenHash: hashToken(token),
      setupExpiresAt: fromNow(SETUP_MS),
    },
  });
  return token;
}

/** Wipe a user's password, 2FA and devices at once, and return a new setup token. */
export async function resetUser(db: PrismaClient, userId: string): Promise<string> {
  const token = newToken();
  await db.$transaction([
    db.session.deleteMany({ where: { userId } }),
    db.recoveryCode.deleteMany({ where: { userId } }),
    db.user.update({
      where: { id: userId },
      data: {
        passwordHash: null,
        totpSecret: null,
        totpEnabledAt: null,
        totpLastStep: null,
        failedAttempts: 0,
        lockedUntil: null,
        setupTokenHash: hashToken(token),
        setupExpiresAt: fromNow(SETUP_MS),
      },
    }),
  ]);
  return token;
}

export async function findSetupUser(db: PrismaClient, token: string): Promise<User | null> {
  return db.user.findFirst({ where: { setupTokenHash: hashToken(token), setupExpiresAt: { gt: new Date() } } });
}

/** Setup step 1: choose a password. Also makes the secret that step 2 shows as a QR code. */
export async function setupPassword(db: PrismaClient, token: string, password: string): Promise<{ error?: string }> {
  const user = await findSetupUser(db, token);
  if (!user) return { error: "This setup link has expired." };
  const problem = passwordProblem(password, user.email);
  if (problem) return { error: problem };
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(password), totpSecret: sealSecret(newTotpSecret()) },
  });
  return {};
}

/** Setup step 2: prove the app works. Turns on the login, and uses up the link. */
export async function finishSetup(
  db: PrismaClient,
  token: string,
  code: string,
  userAgent: string | null
): Promise<{ error?: string; token?: string; recoveryCodes?: string[] }> {
  const user = await findSetupUser(db, token);
  if (!user?.passwordHash || !user.totpSecret) return { error: "This setup link has expired." };
  const step = matchTotp(openSecret(user.totpSecret), code.replace(/\s/g, ""), Date.now());
  if (step === null) return { error: "That code didn't match. Check your phone's clock and try the newest code." };
  const now = new Date();
  const { count } = await db.user.updateMany({
    where: { id: user.id, setupTokenHash: hashToken(token) },
    data: {
      totpEnabledAt: now,
      totpLastStep: step,
      activatedAt: user.activatedAt ?? now,
      setupTokenHash: null,
      setupExpiresAt: null,
    },
  });
  if (count !== 1) return { error: "This setup link has expired." };
  const recoveryCodes = await replaceRecoveryCodes(db, user.id);
  return { token: await createSession(db, user.id, userAgent), recoveryCodes };
}
