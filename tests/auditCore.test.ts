import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withDiffs } from "../src/lib/audit";
import { trackChange, writeCreated, writeEntryAudit } from "../src/lib/auditCore";
import { runDueRecurring } from "../src/lib/recurring";

const dir = mkdtempSync(join(tmpdir(), "beanstalk-audit-"));
const url = `file:${join(dir, "test.db")}`;
const ann = { userId: "u1", userName: "Ann" };
let db: PrismaClient;
let biz: string;

beforeAll(() => {
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
  db = new PrismaClient({ datasourceUrl: url });
}, 60_000);
afterAll(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.business.deleteMany();
  biz = (await db.business.create({ data: { name: "Acme", taxId: "12-3456789" } })).id;
});

const log = async () => withDiffs(await db.auditEvent.findMany({ orderBy: { createdAt: "asc" } }));

describe("changes to records", () => {
  it("say who, what, and each field's old and new value", async () => {
    const c = await db.contact.create({ data: { businessId: biz, name: "Bo", email: "bo@x.co" } });
    await writeCreated(db, ann, "contact", c.id);
    await trackChange(db, ann, "contact", c.id, () =>
      db.contact.update({ where: { id: c.id }, data: { name: "Bob", email: null } })
    );
    await trackChange(db, ann, "contact", c.id, () => db.contact.delete({ where: { id: c.id } }));
    const events = await log();
    expect(events.map((e) => [e.subject, e.action, e.memo, e.userName])).toEqual([
      ["Contact", "CREATED", "Bo", "Ann"],
      ["Contact", "UPDATED", "Bob", "Ann"],
      ["Contact", "DELETED", "Bob", "Ann"],
    ]);
    expect(events[1].changes).toEqual([
      { kind: "field", label: "Name", from: "Bo", to: "Bob" },
      { kind: "field", label: "Email", from: "bo@x.co", to: "—" },
    ]);
  });
  it("aren't logged when nothing changed", async () => {
    const t = await db.tag.create({ data: { businessId: biz, name: "x" } });
    await trackChange(db, ann, "tag", t.id, () => db.tag.update({ where: { id: t.id }, data: { name: "x" } }));
    expect(await log()).toEqual([]);
  });
  it("never write down a tax ID", async () => {
    const c = await db.contact.create({ data: { businessId: biz, name: "Bo", taxId: "98-7654321" } });
    await writeCreated(db, ann, "contact", c.id);
    await trackChange(db, ann, "contact", c.id, () => db.contact.update({ where: { id: c.id }, data: { taxId: "98-7654322" } }));
    await trackChange(db, ann, "business", biz, () => db.business.update({ where: { id: biz }, data: { taxId: null } }));
    const events = await log();
    expect(events[1].changes).toEqual([{ kind: "field", label: "Tax ID", from: "old number", to: "new number" }]);
    expect(events[2].changes).toEqual([{ kind: "field", label: "Tax ID", from: "old number", to: "—" }]);
    expect(JSON.stringify(events)).not.toMatch(/98-?765|12-?345/);
  });
  it("show a budget by account", async () => {
    const a = await db.account.create({ data: { businessId: biz, name: "Repairs", type: "EXPENSE" } });
    await trackChange(db, ann, "budget", `${biz}:2027`, () =>
      db.budget.createMany({
        data: Array.from({ length: 12 }, (_, i) => ({ businessId: biz, accountId: a.id, year: 2027, month: i + 1, amount: 5000 })),
      })
    );
    expect((await log())[0].changes).toEqual([{ kind: "field", label: "Repairs", from: "—", to: "$50.00 a month" }]);
  });
});

describe("journal entries", () => {
  const entry = async () => {
    const [cash, exp] = await Promise.all(
      ["Cash", "Supplies"].map((name) => db.account.create({ data: { businessId: biz, name, type: "ASSET" } }))
    );
    return [
      { accountId: exp.id, debit: 500, credit: 0 },
      { accountId: cash.id, debit: 0, credit: 500 },
    ];
  };
  it("include their tags", async () => {
    const tag = await db.tag.create({ data: { businessId: biz, name: "Trip" } });
    const e = await db.journalEntry.create({ data: { businessId: biz, date: new Date(), memo: "m", lines: { create: await entry() } } });
    await writeEntryAudit(db, ann, "CREATED", e.id);
    await db.entryTag.create({ data: { entryId: e.id, tagId: tag.id } });
    await writeEntryAudit(db, ann, "UPDATED", e.id);
    expect((await log())[1].changes).toEqual([{ kind: "field", label: "Tags", from: "—", to: "Trip" }]);
  });
  it("are logged for each recurring transaction posted", async () => {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - 2);
    await db.recurringTransaction.create({
      data: { businessId: biz, name: "Daily", frequency: "DAILY", nextRun: start, lines: { create: await entry() } },
    });
    const posted = await runDueRecurring(biz, ann, db);
    expect(posted).toBeGreaterThanOrEqual(2);
    const events = await log();
    expect(events.length).toBe(posted);
    expect(events.every((e) => e.userName === "Ann" && e.memo === "Daily" && e.entryId)).toBe(true);
  });
});
