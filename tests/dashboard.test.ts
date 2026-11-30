import { describe, expect, it } from "vitest";
import { billsDueSoon, buildRentStatus, staleReconciliations, type RentLine } from "../src/lib/dashboard";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const rent = (contactId: string | null, name: string | null, className: string | null, date: string, amount: number): RentLine => ({
  contactId,
  contactName: name,
  className,
  date: d(date),
  amount,
});

describe("buildRentStatus", () => {
  const lines = [
    rent("a", "Tenant A", "Lake House", "2025-09-05", 120000),
    rent("a", "Tenant A", "Lake House", "2025-10-05", 125000),
    rent("a", "Tenant A", "Lake House", "2025-11-03", 125000),
    rent("b", "Tenant B", "Main St", "2025-10-01", 95000),
    rent("b", "Tenant B", "Main St", "2025-11-02", 50000),
    rent("c", "Tenant C", "Main St", "2025-09-01", 80000),
    rent("d", "Tenant D", "Main St", "2025-11-20", 70000),
    rent(null, null, "Lake House", "2025-11-15", 10000),
    rent("a", "Tenant A", "Lake House", "2025-12-01", 125000), // next month: ignored
  ];
  const r = buildRentStatus(lines, d("2025-11-01"));
  const row = (key: string) => r.rows.find((x) => x.key === key)!;

  it("compares this month with the latest earlier month per tenant", () => {
    expect(row("a")).toMatchObject({ expected: 125000, received: 125000, status: "paid", property: "Lake House" });
    expect(row("a").receivedOn).toEqual(d("2025-11-03"));
    expect(row("b")).toMatchObject({ expected: 95000, received: 50000, status: "partial" });
    expect(row("c")).toMatchObject({ expected: 80000, received: 0, status: "unpaid", receivedOn: null });
  });

  it("keeps new tenants and untagged rent visible", () => {
    expect(row("d")).toMatchObject({ expected: 0, received: 70000, status: "paid" });
    expect(row("none:Lake House")).toMatchObject({ name: "No tenant on the line", received: 10000, status: "paid" });
  });

  it("totals and sorts by property then name", () => {
    expect(r.rows.map((x) => x.key)).toEqual(["none:Lake House", "a", "b", "c", "d"]);
    expect(r.expected).toBe(125000 + 95000 + 80000);
    expect(r.received).toBe(125000 + 50000 + 70000 + 10000);
    expect(r.outstanding).toBe(2);
  });

  it("returns nothing when there is no rent history", () => {
    expect(buildRentStatus([], d("2025-11-01"))).toEqual({ rows: [], expected: 0, received: 0, outstanding: 0 });
  });
});

describe("staleReconciliations", () => {
  it("flags accounts whose last statement is older than the window", () => {
    const accounts = [
      { id: "fresh", lastStatementDate: d("2025-11-01") },
      { id: "edge", lastStatementDate: d("2025-10-17") },
      { id: "old", lastStatementDate: d("2025-08-31") },
    ];
    expect(staleReconciliations(accounts, d("2025-12-01")).map((a) => a.id)).toEqual(["old"]);
    expect(staleReconciliations(accounts, d("2025-12-01"), 30).map((a) => a.id)).toEqual(["edge", "old"]);
  });
});

describe("billsDueSoon", () => {
  it("counts unpaid bills that are overdue or due within the window", () => {
    const bills = [
      { dueDate: d("2025-11-20"), open: 5000 }, // overdue
      { dueDate: d("2025-12-10"), open: 2500 }, // due soon
      { dueDate: d("2025-12-20"), open: 9900 }, // beyond 14 days
      { dueDate: d("2025-11-01"), open: 0 }, // paid
    ];
    expect(billsDueSoon(bills, d("2025-12-01"))).toEqual({ count: 2, overdue: 1, total: 7500 });
  });
});
