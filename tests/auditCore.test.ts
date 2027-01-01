import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withDiffs } from "../src/lib/audit";
import { trackChange, writeCreated, writeEntryAudit } from "../src/lib/auditCore";
import { auditExport, auditPage } from "../src/lib/auditQuery";
import { ledgerLines, ledgerPage } from "../src/lib/ledgerQuery";
import { transactionPage, type TransactionSort } from "../src/lib/transactionPages";
import { runDueRecurring } from "../src/lib/recurring";

// Next.js resolves this marker itself; plain Node has no such package.
vi.mock("server-only", () => ({}));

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

describe("the log page and export", () => {
  const add = (n: number, memo: string, extra = {}) =>
    db.auditEvent.create({
      data: { businessId: biz, action: "CREATED", memo, subject: "Tag", createdAt: new Date(2026, 0, n), ...extra },
    });
  const snapshot = (reference: string) => JSON.stringify({ date: "2026-01-01", reference, status: "POSTED", lines: [] });

  it("reaches every event exactly once, newest first", async () => {
    for (let n = 1; n <= 7; n++) await add(n, String(n));
    const other = await db.business.create({ data: { name: "Beta" } });
    await add(9, "theirs", { businessId: other.id });
    const pages = await Promise.all([1, 2, 3].map((page) => auditPage(biz, page, { db, size: 3 })));
    expect(pages.flatMap((p) => p.rows.map((r) => r.memo))).toEqual(["7", "6", "5", "4", "3", "2", "1"]);
    expect(pages[0].window).toMatchObject({ page: 1, pages: 3, total: 7 });
    expect((await auditPage(biz, 99, { db, size: 3 })).window.page).toBe(3);
    expect((await auditPage(biz, NaN, { db, size: 3 })).window.page).toBe(1);
  });
  it("shows what changed even when the earlier version is on another page", async () => {
    await add(1, "Rent", { subject: null, entryId: "e1", detail: snapshot("A") });
    for (let n = 2; n <= 5; n++) await add(n, String(n));
    await add(6, "Rent", { subject: null, entryId: "e1", action: "UPDATED", detail: snapshot("B") });
    const { rows } = await auditPage(biz, 1, { db, size: 3 });
    expect(rows[0].changes).toEqual([{ kind: "field", label: "Reference", from: "A", to: "B" }]);
  });
  it("exports everything, with typed text kept as text", async () => {
    await add(1, "=1+1", { userName: "Ann", detail: JSON.stringify({ changes: [{ label: "Name", from: "x", to: "y" }] }) });
    await add(2, "Rent", { subject: null, amount: 12345 });
    const rows = await auditExport(biz, db);
    expect(rows.slice(1)).toEqual([
      ["2026-01-02 00:00:00", "", "created", "Transaction", "Rent", 12345, ""],
      ["2026-01-01 00:00:00", "Ann", "created", "Tag", "'=1+1", "", "Name: x → y"],
    ]);
  });
});

describe("transaction pages", () => {
  it("reach every entry once, in order across pages, for every sort", async () => {
    const accounts = await Promise.all(
      ["Bank", "Cash", "Visa"].map((name) => db.account.create({ data: { businessId: biz, name, type: "ASSET" } }))
    );
    for (let n = 0; n < 11; n++) {
      const lines = [
        { accountId: accounts[n % 3].id, debit: (n * 7) % 5, credit: 0, cleared: ["NONE", "CLEARED", "RECONCILED"][n % 3] },
        { accountId: accounts[(n + 1) % 3].id, debit: 0, credit: (n * 7) % 5 },
      ];
      // Several share a date and a memo, where a loose sort would repeat or skip rows.
      await db.journalEntry.create({
        data: { businessId: biz, date: new Date(Date.UTC(2026, 0, 1 + (n % 2))), memo: `m${n % 3}`, status: n === 4 ? "VOID" : "POSTED", lines: { create: lines } },
      });
    }
    const rank = { void: 0, "": 1, C: 2, R: 3 };
    for (const sort of ["date", "memo", "accounts", "amount", "status"] as TransactionSort[]) {
      for (const dir of ["asc", "desc"] as const) {
        const get = (page: number, size: number) => transactionPage({ businessId: biz }, { sort, dir, page, size, db });
        const pages = await Promise.all([1, 2, 3].map((p) => get(p, 4)));
        const rows = pages.flatMap((p) => p.rows);
        expect(rows.map((r) => r.entry.id)).toEqual((await get(1, 50)).rows.map((r) => r.entry.id));
        expect(new Set(rows.map((r) => r.entry.id)).size).toBe(11);
        const key = (r: (typeof rows)[number]) =>
          ({ date: +r.entry.date, memo: r.entry.memo, accounts: r.accountsLabel, amount: r.amount, status: rank[r.status] })[sort];
        const keys = rows.map(key);
        const sorted = [...keys].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
        expect(keys).toEqual(dir === "asc" ? sorted : sorted.reverse());
      }
    }
  });
});

describe("general ledger", () => {
  it("pages cover exactly what the export does, and no-class means no class", async () => {
    const [a, b] = await Promise.all(["A", "B"].map((name) => db.account.create({ data: { businessId: biz, name, type: "ASSET" } })));
    const cls = await db.class.create({ data: { businessId: biz, name: "North" } });
    for (let n = 0; n < 9; n++) {
      await db.journalEntry.create({
        data: {
          businessId: biz,
          date: new Date(Date.UTC(2026, 0, 1 + (n % 2))),
          memo: `m${n}`,
          status: n === 8 ? "VOID" : "POSTED",
          lines: { create: [{ accountId: a.id, debit: n, credit: 0, classId: cls.id }, { accountId: b.id, debit: 0, credit: n }] },
        },
      });
    }
    const all = (await ledgerLines(biz, {}, db)).map((l) => l.id);
    expect(all).toHaveLength(16);
    const pages = await Promise.all([1, 2, 3, 4].map((p) => ledgerPage(biz, {}, p, { db, size: 5 })));
    expect(pages.flatMap((p) => p.lines.map((l) => l.id))).toEqual(all);
    expect((await ledgerLines(biz, { class: "none" }, db)).map((l) => l.account.name)).toEqual(Array(8).fill("B"));
    expect(await ledgerLines(biz, { account: a.id, class: "none" }, db)).toEqual([]);
  });
});
