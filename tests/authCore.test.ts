import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as auth from "../src/lib/authCore";
import { openSecret } from "../src/lib/authKey";
import { passwordProblem } from "../src/lib/password";
import { base32Decode, base32Encode, matchTotp, totpCode, totpStep } from "../src/lib/totp";

const dir = mkdtempSync(join(tmpdir(), "beanstalk-auth-"));
const url = `file:${join(dir, "test.db")}`;
let db: PrismaClient;

beforeAll(() => {
  process.env.AUTH_KEY = randomBytes(32).toString("base64");
  delete process.env.AUTH_PASSWORD;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
  db = new PrismaClient({ datasourceUrl: url });
}, 60_000);
afterAll(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const EMAIL = "pat@example.com";
const PASSWORD = "correct horse battery";
let recovery: string[];
let firstSession: string;

const secret = async () => openSecret((await db.user.findUniqueOrThrow({ where: { email: EMAIL } })).totpSecret!);
/** Move to a fresh 30-second window, where the next code hasn't been used. */
const tick = (ms = 30_000) => vi.setSystemTime(Date.now() + ms);
const code = async () => totpCode(await secret(), totpStep(Date.now()));
const wrong = async () => ((await code()) === "000000" ? "111111" : "000000");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await db.user.deleteMany();
  const token = await auth.createUser(db, " Pat@Example.com ", "Pat");
  expect(await auth.setupPassword(db, token, PASSWORD)).toEqual({});
  const done = await auth.finishSetup(db, token, await code(), "test");
  recovery = done.recoveryCodes!;
  firstSession = done.token!;
  tick();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("one-time codes", () => {
  it("match the published test values", () => {
    const key = base32Encode(Buffer.from("12345678901234567890"));
    expect(totpCode(key, totpStep(59_000))).toBe("287082");
    expect(totpCode(key, totpStep(1_111_111_109_000))).toBe("081804");
    expect(totpCode(key, totpStep(20_000_000_000_000))).toBe("353130");
    expect(base32Decode(key).toString()).toBe("12345678901234567890");
  });
  it("allow one step of drift and no more", () => {
    const key = base32Encode(Buffer.from("12345678901234567890"));
    const now = 1_111_111_109_000;
    expect(matchTotp(key, totpCode(key, totpStep(now) - 1), now)).toBe(totpStep(now) - 1);
    expect(matchTotp(key, totpCode(key, totpStep(now) - 2), now)).toBeNull();
  });
});

describe("setup", () => {
  it("turns the login on, and the link works once", async () => {
    const token = await auth.resetUser(db, (await db.user.findFirstOrThrow()).id);
    await auth.setupPassword(db, token, PASSWORD);
    expect((await auth.finishSetup(db, token, await wrong(), null)).error).toBeTruthy();
    expect((await auth.finishSetup(db, token, await code(), null)).token).toBeTruthy();
    expect((await auth.finishSetup(db, token, await code(), null)).error).toMatch(/expired/);
    expect((await auth.setupPassword(db, token, PASSWORD)).error).toMatch(/expired/);
  });
  it("expires the link after an hour", async () => {
    const token = await auth.createUser(db, "sam@example.com", "Sam");
    tick(auth.SETUP_MS + 1);
    expect((await auth.setupPassword(db, token, PASSWORD)).error).toMatch(/expired/);
  });
  it("leaves the app open until someone finishes, then never reopens it", async () => {
    const user = await db.user.findFirstOrThrow();
    expect(await auth.authRequired(db)).toBe(true);
    await auth.resetUser(db, user.id);
    expect(await auth.authRequired(db)).toBe(true);
    expect(await auth.readSession(db, firstSession)).toBeNull();
    await db.user.deleteMany();
    await auth.createUser(db, EMAIL, "Pat");
    expect(await auth.authRequired(db)).toBe(false);
  });
  it("rejects weak passwords", () => {
    expect(passwordProblem("short")).toBeTruthy();
    expect(passwordProblem("aaaaaaaaaaaaaaaa")).toBeTruthy();
    expect(passwordProblem("pat@example.com1", EMAIL)).toBeTruthy();
    expect(passwordProblem(PASSWORD, EMAIL)).toBeNull();
  });
  it("stores no password, secret, code or token in the clear", async () => {
    const dump = JSON.stringify([
      await db.user.findMany(),
      await db.session.findMany(),
      await db.recoveryCode.findMany(),
    ]);
    for (const value of [PASSWORD, await secret(), firstSession, ...recovery, recovery[0].replace("-", "")]) {
      expect(dump).not.toContain(value);
    }
  });
});

describe("signing in", () => {
  it("needs both the password and a code", async () => {
    expect(await auth.startSignIn(db, EMAIL, "wrong password!", null)).toBeNull();
    expect(await auth.startSignIn(db, "nobody@example.com", PASSWORD, null)).toBeNull();
    const pending = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    expect(await auth.readSession(db, pending)).toBeNull(); // password alone opens nothing
    const done = await auth.finishSignIn(db, pending, await code());
    expect((await auth.readSession(db, done.token))?.user.name).toBe("Pat");
    expect((await auth.finishSignIn(db, pending, await code())).expired).toBe(true);
  });
  it("refuses a code that was already used", async () => {
    const used = await code();
    await auth.finishSignIn(db, (await auth.startSignIn(db, EMAIL, PASSWORD, null))!, used);
    const again = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    expect((await auth.finishSignIn(db, again, used)).error).toBeTruthy();
  });
  it("accepts each recovery code once, however it's typed", async () => {
    expect(recovery).toHaveLength(10);
    const typed = ` ${recovery[0].toLowerCase().replace("-", " ")} `;
    const first = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    expect((await auth.finishSignIn(db, first, typed)).token).toBeTruthy();
    const second = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    expect((await auth.finishSignIn(db, second, recovery[0])).error).toBeTruthy();
  });
  it("gives up on the code step after ten minutes", async () => {
    const pending = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    tick(auth.PENDING_MS + 1);
    expect((await auth.finishSignIn(db, pending, await code())).expired).toBe(true);
  });
});

describe("wrong guesses", () => {
  it("pause sign-in after five, even for the right password, for 15 minutes", async () => {
    for (let i = 0; i < 5; i++) await auth.startSignIn(db, EMAIL, "wrong password!", null);
    expect(await auth.startSignIn(db, EMAIL, PASSWORD, null)).toBeNull();
    tick(auth.LOCK_MS - 1000);
    expect(await auth.startSignIn(db, EMAIL, PASSWORD, null)).toBeNull();
    tick(2000);
    expect(await auth.startSignIn(db, EMAIL, PASSWORD, null)).toBeTruthy();
  });
  it("can't be reset by re-entering the password between code guesses", async () => {
    let locked = false;
    for (let i = 0; i < 5; i++) {
      const pending = await auth.startSignIn(db, EMAIL, PASSWORD, null);
      expect(pending).toBeTruthy();
      locked = (await auth.finishSignIn(db, pending!, await wrong())).error === auth.LOCKED_MESSAGE;
    }
    expect(locked).toBe(true);
    expect(await auth.startSignIn(db, EMAIL, PASSWORD, null)).toBeNull();
  });
  it("can't be outrun by guessing in parallel", async () => {
    const pending = (await auth.startSignIn(db, EMAIL, PASSWORD, null))!;
    const bad = await wrong();
    await Promise.all(Array.from({ length: 12 }, () => auth.finishSignIn(db, pending, bad)));
    const user = await db.user.findFirstOrThrow();
    expect(user.failedAttempts).toBe(auth.MAX_ATTEMPTS);
    expect(user.lockedUntil).not.toBeNull();
    expect((await auth.finishSignIn(db, pending, await code())).error).toBe(auth.LOCKED_MESSAGE);
  });
});

describe("sessions", () => {
  it("end after 7 idle days, or 30 days in all", async () => {
    tick(auth.IDLE_MS - 60_000);
    const session = (await auth.readSession(db, firstSession))!;
    expect(session).toBeTruthy();
    await auth.touchSession(db, session);
    for (let i = 0; i < 3; i++) {
      tick(auth.IDLE_MS - 60_000);
      const s = await auth.readSession(db, firstSession);
      expect(s).toBeTruthy();
      await auth.touchSession(db, s!);
    }
    tick(3 * 24 * 60 * 60_000); // day 31, used recently
    expect(await auth.readSession(db, firstSession)).toBeNull();
  });
  it("end when left unused", async () => {
    tick(auth.IDLE_MS + 1);
    expect(await auth.readSession(db, firstSession)).toBeNull();
  });
  it("ask for a code again before sensitive steps", async () => {
    tick(auth.VERIFIED_MS);
    const session = (await auth.readSession(db, firstSession))!;
    expect(auth.recentlyVerified(session)).toBe(false);
    expect((await auth.verifySession(db, session, await wrong())).error).toBeTruthy();
    expect(await auth.verifySession(db, session, await code())).toEqual({});
    expect(auth.recentlyVerified((await auth.readSession(db, firstSession))!)).toBe(true);
  });
  it("on other devices end when the password changes", async () => {
    const other = (await auth.finishSignIn(db, (await auth.startSignIn(db, EMAIL, PASSWORD, null))!, await code())).token;
    const session = (await auth.readSession(db, firstSession))!;
    expect((await auth.changePassword(db, session, "not it at all", "a brand new password")).error).toBeTruthy();
    expect(await auth.changePassword(db, session, PASSWORD, "a brand new password")).toEqual({});
    expect(await auth.readSession(db, other)).toBeNull();
    expect(await auth.readSession(db, firstSession)).toBeTruthy();
    expect(await auth.startSignIn(db, EMAIL, PASSWORD, null)).toBeNull();
    expect(await auth.startSignIn(db, EMAIL, "a brand new password", null)).toBeTruthy();
  });
  it("end when signed out", async () => {
    await auth.endSession(db, firstSession);
    expect(await auth.readSession(db, firstSession)).toBeNull();
  });
});
