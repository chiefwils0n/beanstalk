import { describe, expect, it } from "vitest";
import {
  NO_STATE_KEY,
  UNMAPPED_TAX_LINE,
  buildTaxSummaryByState,
  normalizeState,
  splitByWeights,
} from "../src/lib/taxByState";

const accounts = [
  { id: "rent", code: "4040", name: "Rental Income", type: "INCOME", taxLine: "Rents received" },
  { id: "repairs", code: "6370", name: "Repairs", type: "EXPENSE", taxLine: "Repairs" },
  { id: "fees", code: "6150", name: "Accounting Fees", type: "EXPENSE", taxLine: null },
  { id: "bank", code: "1000", name: "Checking", type: "ASSET", taxLine: null },
];
const classes = [
  { id: "lake", name: "Lake House", state: "AL" },
  { id: "main", name: "Main St", state: "tx" },
  { id: "hq", name: "Head Office", state: null },
];
// AL: income 300.00, repairs 50.00 · TX: income 100.00 · no state: fees 100.01 (one unclassified).
const lines = [
  { accountId: "rent", classId: "lake", debit: 0, credit: 30000 },
  { accountId: "rent", classId: "main", debit: 0, credit: 10000 },
  { accountId: "repairs", classId: "lake", debit: 5000, credit: 0 },
  { accountId: "fees", classId: "hq", debit: 6001, credit: 0 },
  { accountId: "fees", classId: null, debit: 4000, credit: 0 },
  { accountId: "bank", classId: "lake", debit: 30000, credit: 0 },
];

describe("normalizeState", () => {
  it("accepts known codes in any case and rejects everything else", () => {
    expect(normalizeState(" sc ")).toBe("SC");
    expect(normalizeState("ZZ")).toBeNull();
    expect(normalizeState("")).toBeNull();
    expect(normalizeState(null)).toBeNull();
  });
});

describe("splitByWeights", () => {
  it("always sums to the amount, giving leftover cents to the heaviest weight", () => {
    expect(splitByWeights(10001, [30000, 10000])).toEqual([7501, 2500]);
    expect(splitByWeights(-10001, [30000, 10000])).toEqual([-7501, -2500]);
    expect(splitByWeights(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitByWeights(100, [0, 0])).toEqual([0, 0]);
  });
});

describe("buildTaxSummaryByState", () => {
  it("puts each class's activity in its state column and the rest under No state", () => {
    const r = buildTaxSummaryByState({ accounts, lines, classes });
    expect(r.columns.map((c) => c.key)).toEqual(["AL", "TX", NO_STATE_KEY]);
    expect(r.columns[2].sources).toEqual(["Head Office", "Unclassified"]);
    expect(r.columns.map((c) => c.drillClassId)).toEqual(["lake", "main", undefined]);
    expect(r.incomeTotals).toEqual({ AL: 30000, TX: 10000, [NO_STATE_KEY]: 0 });
    expect(r.expenseTotals).toEqual({ AL: 5000, TX: 0, [NO_STATE_KEY]: 10001 });
    expect(r.netTotals).toEqual({ AL: 25000, TX: 10000, [NO_STATE_KEY]: -10001 });
    expect(r.netProfit).toBe(24999);
    expect(r.unassignedNet).toBe(-10001);
    expect(r.expenseGroups.map((g) => g.taxLine)).toEqual(["Repairs", UNMAPPED_TAX_LINE]);
    expect(r.allocated).toBe(false);
    expect(r.hasStates).toBe(true);
  });

  it("spreads no-state activity by share of income without changing the totals", () => {
    const r = buildTaxSummaryByState({ accounts, lines, classes, allocate: "income" });
    expect(r.columns.map((c) => c.key)).toEqual(["AL", "TX"]);
    expect(r.columns.every((c) => c.drillClassId === undefined)).toBe(true);
    expect(r.shares).toEqual({ AL: 0.75, TX: 0.25 });
    expect(r.expenseTotals).toEqual({ AL: 5000 + 7501, TX: 2500 });
    expect(r.totalExpenses).toBe(15001);
    expect(r.netTotals.AL + r.netTotals.TX).toBe(r.netProfit);
    expect(r.netProfit).toBe(24999);
  });

  it("leaves everything in one column when no class has a state", () => {
    const r = buildTaxSummaryByState({
      accounts,
      lines,
      classes: classes.map((c) => ({ ...c, state: null })),
      allocate: "income",
    });
    expect(r.columns.map((c) => c.key)).toEqual([NO_STATE_KEY]);
    expect(r.allocated).toBe(false);
    expect(r.hasStates).toBe(false);
    expect(r.netProfit).toBe(24999);
  });
});
