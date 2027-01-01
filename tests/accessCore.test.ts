import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as access from "../src/lib/accessCore";

const dir = mkdtempSync(join(tmpdir(), "beanstalk-access-"));
const url = `file:${join(dir, "test.db")}`;
let db: PrismaClient;
let a: string, b: string, ann: string, bo: string;

beforeAll(() => {
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
  db = new PrismaClient({ datasourceUrl: url });
}, 60_000);
afterAll(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.user.deleteMany();
  await db.userEvent.deleteMany();
  await db.business.deleteMany();
  a = (await db.business.create({ data: { name: "Acme" } })).id;
  b = (await db.business.create({ data: { name: "Beta" } })).id;
  ann = (await db.user.create({ data: { email: "ann@x.co", name: "Ann", owner: true, totpEnabledAt: new Date() } })).id;
  bo = (await db.user.create({ data: { email: "bo@x.co", name: "Bo" } })).id;
});

const log = async () => (await db.userEvent.findMany({ orderBy: { createdAt: "asc" } })).map((e) => e.summary);

describe("who has what", () => {
  it("is set per business and logged in words", async () => {
    await access.grantNewUser(db, "Ann", bo, { owner: false, roles: { [a]: "bookkeeper" } });
    await access.changeAccess(db, "Ann", bo, { owner: false, roles: { [a]: "viewer", [b]: "bookkeeper" } });
    await access.changeAccess(db, "Ann", bo, { owner: false, roles: { [a]: "viewer", [b]: "bookkeeper" } }); // no change
    expect(await db.businessAccess.count({ where: { userId: bo } })).toBe(2);
    expect(await log()).toEqual([
      "Added Bo: Bookkeeper on Acme",
      "Changed Bo from Bookkeeper on Acme to Viewer on Acme, Bookkeeper on Beta",
    ]);
  });
  it("refuses a made-up role", async () => {
    const roles = { [a]: "admin" } as unknown as access.Grant["roles"];
    await expect(access.changeAccess(db, "Ann", bo, { owner: false, roles })).rejects.toThrow();
    expect(await db.businessAccess.count()).toBe(0);
  });
  it("always leaves an owner who can sign in", async () => {
    const none = { owner: false, roles: {} };
    await expect(access.changeAccess(db, "Ann", ann, none)).rejects.toThrow(access.AccessError);
    await expect(access.removeUser(db, "Ann", ann)).rejects.toThrow(access.AccessError);
    await access.changeAccess(db, "Ann", bo, { owner: true, roles: {} });
    await expect(access.removeUser(db, "Ann", ann)).rejects.toThrow(access.AccessError); // Bo hasn't finished setup
    expect((await db.user.findUniqueOrThrow({ where: { id: ann } })).owner).toBe(true);
    await db.user.update({ where: { id: bo }, data: { totpEnabledAt: new Date() } });
    await access.removeUser(db, "Bo", ann);
    expect(await db.user.count()).toBe(1);
  });
  it("goes away with the person or the business", async () => {
    await access.grantNewUser(db, "Ann", bo, { owner: false, roles: { [a]: "viewer", [b]: "viewer" } });
    await db.business.delete({ where: { id: a } });
    expect(await db.businessAccess.count()).toBe(1);
    await access.removeUser(db, "Ann", bo);
    expect(await db.businessAccess.count()).toBe(0);
  });
});

describe("records", () => {
  it("know their business, and forms can't point at another one's", async () => {
    const mine = await db.account.create({ data: { businessId: a, name: "Cash", type: "ASSET" } });
    const theirs = await db.account.create({ data: { businessId: b, name: "Cash", type: "ASSET" } });
    const entry = await db.journalEntry.create({
      data: { businessId: b, date: new Date(), memo: "x", lines: { create: [{ accountId: theirs.id, debit: 1, credit: 0 }] } },
      include: { lines: true },
    });
    expect(await access.businessOf(db, "account", theirs.id)).toBe(b);
    expect(await access.businessOf(db, "account", "nope")).toBeNull();
    expect(await access.businessOf(db, "account", "")).toBeNull();
    await access.assertSameBusiness(db, a, { account: [mine.id, mine.id, "", null, undefined] });
    await expect(access.assertSameBusiness(db, a, { account: [mine.id, theirs.id] })).rejects.toThrow(/another business/);
    await expect(access.assertSameBusiness(db, a, { line: [entry.lines[0].id] })).rejects.toThrow();
    await expect(access.assertSameBusiness(db, a, { contact: ["nope"] })).rejects.toThrow();
  });
});
