import { describe, expect, it } from "vitest";
import { NO_CLASS_KEY, buildForm8825, form8825LineOf } from "../src/lib/form8825";

describe("form8825LineOf", () => {
  it("translates Schedule E labels to Form 8825 lines", () => {
    expect(form8825LineOf("Rents received (Sch E Line 3)", "INCOME")).toBe("2a");
    expect(form8825LineOf("Other rental income (Sch E Line 3)", "INCOME")).toBe("2b");
    expect(form8825LineOf("Royalties (Sch E Line 4)", "INCOME")).toBeNull();
    expect(form8825LineOf("Mortgage interest (Sch E Line 12)", "EXPENSE")).toBe("8");
    expect(form8825LineOf("Legal & professional (Sch E Line 10)", "EXPENSE")).toBe("9");
    expect(form8825LineOf("Taxes (Sch E Line 16)", "EXPENSE")).toBe("10");
    expect(form8825LineOf("Repairs (Sch E Line 14)", "EXPENSE")).toBe("11");
    expect(form8825LineOf("Depreciation (Schedule E, line 18)", "EXPENSE")).toBe("14");
    expect(form8825LineOf("Management fees (Sch E Line 11)", "EXPENSE")).toBe("17");
  });

  it("honours an explicit 8825 line and rejects ones of the wrong kind", () => {
    expect(form8825LineOf("Wages (8825 Line 13)", "EXPENSE")).toBe("13");
    expect(form8825LineOf("Gross rents (Form 8825, line 2a)", "INCOME")).toBe("2a");
    expect(form8825LineOf("Rents (8825 Line 2)", "INCOME")).toBe("2a");
    expect(form8825LineOf("Wages (8825 Line 13)", "INCOME")).toBeNull();
    expect(form8825LineOf("Reserved (8825 Line 15)", "EXPENSE")).toBeNull();
  });

  it("leaves non-rental and missing tax lines off the form", () => {
    expect(form8825LineOf("Office expense (Sch C Line 18)", "EXPENSE")).toBeNull();
    expect(form8825LineOf(null, "EXPENSE")).toBeNull();
    expect(form8825LineOf("Rents received (Sch E Line 3)", "ASSET")).toBeNull();
  });
});

describe("buildForm8825", () => {
  const accounts = [
    { id: "rent", code: "4040", name: "Rental Income", type: "INCOME", taxLine: "Rents received (Sch E Line 3)" },
    { id: "div", code: "4010", name: "Dividends", type: "INCOME", taxLine: "Dividends — Schedule B (1099-DIV)" },
    { id: "repairs", code: "6370", name: "Repairs", type: "EXPENSE", taxLine: "Repairs (Sch E Line 14)" },
    { id: "mgmt", code: "6345", name: "Management Fees", type: "EXPENSE", taxLine: "Management fees (Sch E Line 11)" },
    { id: "hoa", code: "6325", name: "HOA", type: "EXPENSE", taxLine: "Other (Sch E Line 19)" },
    { id: "office", code: "6120", name: "Office", type: "EXPENSE", taxLine: "Office expense (Sch C Line 18)" },
    { id: "misc", code: "6450", name: "Uncategorized", type: "EXPENSE", taxLine: null },
  ];
  const classes = [
    { id: "main", name: "Main St" },
    { id: "lake", name: "Lake House" },
    { id: "idle", name: "Unused" },
  ];
  const lines = [
    { accountId: "rent", classId: "lake", debit: 0, credit: 120000 },
    { accountId: "rent", classId: "main", debit: 0, credit: 90000 },
    { accountId: "div", classId: null, debit: 0, credit: 500 },
    { accountId: "repairs", classId: "lake", debit: 20000, credit: 0 },
    { accountId: "mgmt", classId: "lake", debit: 12000, credit: 0 },
    { accountId: "hoa", classId: "main", debit: 3000, credit: 0 },
    { accountId: "office", classId: null, debit: 7000, credit: 0 },
    { accountId: "misc", classId: "gone", debit: 100, credit: 0 },
  ];
  const r = buildForm8825({ accounts, lines, classes });
  const line = (no: string) => [...r.incomeLines, ...r.expenseLines].find((l) => l.line === no)!;

  it("gives each class with activity a column, plus Unclassified", () => {
    expect(r.columns).toEqual([
      { key: "lake", name: "Lake House" },
      { key: "main", name: "Main St" },
      { key: NO_CLASS_KEY, name: "Unclassified" },
    ]);
  });

  it("places accounts on their form lines per property", () => {
    expect(line("2a").values).toEqual({ lake: 120000, main: 90000, [NO_CLASS_KEY]: 0 });
    expect(line("11").values.lake).toBe(20000);
    expect(line("17").accounts.map((a) => a.account.id)).toEqual(["hoa", "mgmt"]);
    expect(line("17").total).toBe(15000);
    expect(line("13").total).toBe(0);
    expect(r.incomeTotals).toEqual({ lake: 120000, main: 90000, [NO_CLASS_KEY]: 0 });
    expect(r.expenseTotals).toEqual({ lake: 32000, main: 3000, [NO_CLASS_KEY]: 0 });
    expect(r.netTotals).toEqual({ lake: 88000, main: 87000, [NO_CLASS_KEY]: 0 });
    expect(r.totalIncome).toBe(210000);
    expect(r.totalExpenses).toBe(35000);
    expect(r.net).toBe(175000);
  });

  it("keeps non-8825 activity separate and ties the whole thing to net income", () => {
    expect(r.other.incomeGroups.map((g) => g.taxLine)).toEqual(["Dividends — Schedule B (1099-DIV)"]);
    expect(r.other.expenseGroups.map((g) => g.total)).toEqual([7000, 100]);
    expect(r.other.net).toBe(500 - 7100);
    expect(r.overallNetTotals).toEqual({ lake: 88000, main: 87000, [NO_CLASS_KEY]: -6600 });
    expect(r.overallNet).toBe(175000 - 6600);
  });
});
