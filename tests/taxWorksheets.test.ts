import { describe, expect, it } from "vitest";
import { buildPartnerCapital } from "../src/lib/partnerCapital";
import { depreciationSchedule, monthsInService } from "../src/lib/fixedAssets";
import { buildTaxReadiness } from "../src/lib/taxReadiness";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("buildPartnerCapital", () => {
  const accounts = [
    { id: "inv", code: "3010", name: "Owner's Investment", type: "EQUITY" },
    { id: "draw", code: "3020", name: "Owner's Draw", type: "EQUITY" },
    { id: "rent", code: "4040", name: "Rent", type: "INCOME" },
    { id: "exp", code: "6370", name: "Repairs", type: "EXPENSE" },
    { id: "bank", code: "1100", name: "Cash", type: "ASSET" },
  ];
  const partners = [
    { id: "a", name: "Partner A", contactId: "ca", ownershipPct: 60 },
    { id: "b", name: "Partner B", contactId: null, ownershipPct: 40 },
  ];
  const lines = [
    // Before the year: A put in 1,000.00 (tagged); the business earned 500.00.
    { accountId: "inv", contactId: "ca", debit: 0, credit: 100000, date: d("2024-03-01") },
    { accountId: "rent", contactId: null, debit: 0, credit: 50000, date: d("2024-06-01") },
    // In the year: untagged contribution 200.00, A draws 300.00, net income 1,000.01.
    { accountId: "inv", contactId: null, debit: 0, credit: 20000, date: d("2025-02-01") },
    { accountId: "draw", contactId: "ca", debit: 30000, credit: 0, date: d("2025-05-01") },
    { accountId: "rent", contactId: null, debit: 0, credit: 150001, date: d("2025-07-01") },
    { accountId: "exp", contactId: null, debit: 50000, credit: 0, date: d("2025-08-01") },
    { accountId: "bank", contactId: "ca", debit: 999, credit: 0, date: d("2025-08-01") },
  ];
  const r = buildPartnerCapital({ year: 2025, partners, accounts, lines });

  it("gives tagged equity lines to their partner and shares the rest by percentage", () => {
    const [a, b] = r.rows;
    expect(a.beginning).toBe(100000 + 30000);
    expect(b.beginning).toBe(20000);
    expect(a.contributions).toBe(12000);
    expect(b.contributions).toBe(8000);
    expect(a.distributions).toBe(-30000);
    expect(b.distributions).toBe(0);
    expect(a.income + b.income).toBe(100001);
    expect(a.income).toBe(60001);
    expect(a.share).toBe(0.6);
  });

  it("foots: partners sum to the totals and beginning + activity = ending", () => {
    for (const key of ["beginning", "contributions", "income", "distributions", "ending"] as const) {
      expect(r.rows.reduce((s, row) => s + row[key], 0)).toBe(r.totals[key]);
    }
    expect(r.totals.ending).toBe(150000 + 20000 + 100001 - 30000);
    expect(r.equityDetail.map((e) => [e.account.id, e.contributions, e.distributions, e.tagged])).toEqual([
      ["inv", 20000, 0, 0],
      ["draw", 0, -30000, -30000],
    ]);
  });

  it("reports nothing allocated when there are no partners", () => {
    const none = buildPartnerCapital({ year: 2025, partners: [], accounts, lines });
    expect(none.allocated).toBe(false);
    expect(none.rows).toEqual([]);
    expect(none.totals.ending).toBe(r.totals.ending);
  });
});

describe("fixed asset depreciation", () => {
  const building = { placedInService: d("2020-03-15"), cost: 27500000, lifeYears: 27.5, convention: "MID_MONTH", disposedAt: null };

  it("counts months in service by convention", () => {
    expect(monthsInService(building, 2019)).toBe(0);
    expect(monthsInService(building, 2020)).toBe(9.5);
    expect(monthsInService(building, 2021)).toBe(12);
    expect(monthsInService({ ...building, convention: "FULL_MONTH" }, 2020)).toBe(10);
    expect(monthsInService({ ...building, convention: "HALF_YEAR" }, 2020)).toBe(6);
    expect(monthsInService({ ...building, disposedAt: d("2025-06-10") }, 2025)).toBe(5.5);
    expect(monthsInService({ ...building, disposedAt: d("2025-06-10") }, 2026)).toBe(0);
  });

  it("depreciates straight-line and stops at cost", () => {
    // 275,000.00 over 27.5 years = 10,000.00 a year; 9.5 months in year one.
    expect(depreciationSchedule(building, 2020)).toEqual({ prior: 0, current: 791667, accumulated: 791667, netBookValue: 26708333 });
    expect(depreciationSchedule(building, 2022)).toEqual({ prior: 1791667, current: 1000000, accumulated: 2791667, netBookValue: 24708333 });
    const appliance = { placedInService: d("2020-01-10"), cost: 100000, lifeYears: 5, convention: "HALF_YEAR", disposedAt: null };
    expect(depreciationSchedule(appliance, 2025)).toEqual({ prior: 90000, current: 10000, accumulated: 100000, netBookValue: 0 });
    expect(depreciationSchedule(appliance, 2026).current).toBe(0);
    expect(depreciationSchedule({ ...building, lifeYears: 0 }, 2025)).toEqual({ prior: 0, current: 0, accumulated: 0, netBookValue: 27500000 });
  });
});

describe("buildTaxReadiness", () => {
  const accounts = [
    { id: "rent", code: "4040", name: "Rent", type: "INCOME", taxLine: "Rents received (Sch E Line 3)" },
    { id: "misc", code: "6450", name: "Uncategorized Expense", type: "EXPENSE", taxLine: null },
    { id: "bank", code: "1100", name: "Checking", type: "ASSET", taxLine: null },
  ];
  const classes = [
    { id: "lake", name: "Lake House", state: "AL" },
    { id: "hq", name: "Head Office", state: null },
  ];
  const lines = [
    { accountId: "rent", classId: "lake", contactId: "t1", debit: 0, credit: 100000 },
    { accountId: "rent", classId: null, contactId: null, debit: 0, credit: 5000 },
    { accountId: "misc", classId: "hq", contactId: null, debit: 2500, credit: 0 },
    { accountId: "bank", classId: null, contactId: null, debit: 102500, credit: 0 },
  ];
  const run = (over: Partial<Parameters<typeof buildTaxReadiness>[0]> = {}) =>
    Object.fromEntries(
      buildTaxReadiness({
        year: 2025,
        accounts,
        lines,
        classes,
        reconciliations: [{ accountId: "bank", lastStatementDate: d("2025-11-30") }],
        lockDate: null,
        depreciation: { assetCount: 1, groups: [{ name: "Lake House", current: 249757, ledger: 249780, difference: 23 }] },
        yearEnded: true,
        ...over,
      }).map((c) => [c.id, c])
    );

  it("flags the gaps", () => {
    const c = run();
    expect(c["no-class"].status).toBe("review");
    expect(c["no-class"].rows).toEqual([
      { label: "4040 Rent", detail: "1 line", amount: 5000, link: { kind: "ledger", accountId: "rent", classId: "none" } },
    ]);
    expect(c["no-tax-line"].rows.map((r) => r.label)).toEqual(["6450 Uncategorized Expense"]);
    expect(c["catch-all"].rows.map((r) => r.amount)).toEqual([2500]);
    expect(c["class-state"].rows.map((r) => r.label)).toEqual(["Head Office"]);
    expect(c["reconciliation"].status).toBe("review");
    expect(c["no-contact"].status).toBe("info");
    expect(c["closing-date"].status).toBe("info");
  });

  it("passes when the data is complete", () => {
    const c = run({
      lines: [{ accountId: "rent", classId: "lake", contactId: "t1", debit: 0, credit: 100000 }],
      reconciliations: [{ accountId: "bank", lastStatementDate: d("2025-12-31") }],
      lockDate: d("2025-12-31"),
    });
    expect(Object.values(c).every((check) => check.status === "ok")).toBe(true);
  });

  it("flags depreciation that is off the schedule by more than rounding", () => {
    const groups = [
      { name: "Lake House", current: 249757, ledger: 247434, difference: -2323 },
      { name: "Cabin", current: 266509, ledger: 266652, difference: 143 },
      { name: "Over", current: 1000, ledger: 1500, difference: 500 },
    ];
    const dep = run({ depreciation: { assetCount: 3, groups } })["depreciation"];
    expect(dep.status).toBe("review");
    expect(dep.rows.map((r) => [r.label, r.amount])).toEqual([["Lake House", -2323], ["Over", 500]]);

    const running = run({ depreciation: { assetCount: 3, groups }, yearEnded: false })["depreciation"];
    expect(running.status).toBe("info");
    expect(running.rows).toEqual([]);

    expect(run({ depreciation: { assetCount: 0, groups: [] } })["depreciation"].status).toBe("info");
  });
});

import { crc32, zipFiles } from "../src/lib/zip";

describe("zipFiles", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes a well-formed stored archive", () => {
    const zip = zipFiles([
      { name: "packet/a.csv", content: "x,y\n1,2" },
      { name: "packet/b.csv", content: "é" },
    ]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralOffset = view.getUint32(end + 16, true);
    expect(view.getUint32(centralOffset, true)).toBe(0x02014b50);
    expect(centralOffset + view.getUint32(end + 12, true)).toBe(end);
    expect(new TextDecoder().decode(zip.slice(30, 42))).toBe("packet/a.csv");
  });
});
