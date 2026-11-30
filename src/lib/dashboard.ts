// Pure calculations behind the dashboard cards (database reads live in dashboardData.ts).

const DAY_MS = 86400000;

export type RentLine = {
  /** Null when the line has no contact. */
  contactId: string | null;
  contactName: string | null;
  className: string | null;
  date: Date;
  /** Cents of rent income (credits less debits). */
  amount: number;
};

export type RentStatus = "paid" | "partial" | "unpaid";

export type RentRow = {
  key: string;
  contactId: string | null;
  name: string;
  /** Class the rent was posted to (the property). */
  property: string;
  /** Rent in the most recent earlier month that had any — what this month should bring. */
  expected: number;
  received: number;
  /** Date of the latest rent line this month, if any. */
  receivedOn: Date | null;
  status: RentStatus;
};

/**
 * Who has paid rent in the month starting `monthStart`. A tenant is expected
 * to pay if they paid in any of the months covered by `lines` before it (the
 * caller decides how far back to look); the expected amount is what they paid
 * in the latest of those months.
 */
export function buildRentStatus(lines: RentLine[], monthStart: Date) {
  const start = monthStart.getTime();
  const end = Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1);
  const monthKey = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

  type Tally = { row: RentRow; prior: Map<number, number> };
  const tallies = new Map<string, Tally>();
  for (const line of lines) {
    const time = line.date.getTime();
    if (time >= end) continue;
    const property = line.className ?? "No class";
    const key = line.contactId ?? `none:${property}`;
    let t = tallies.get(key);
    if (!t) {
      t = {
        row: {
          key,
          contactId: line.contactId,
          name: line.contactName ?? "No tenant on the line",
          property,
          expected: 0,
          received: 0,
          receivedOn: null,
          status: "unpaid",
        },
        prior: new Map(),
      };
      tallies.set(key, t);
    }
    if (time >= start) {
      t.row.received += line.amount;
      t.row.property = property;
      if (!t.row.receivedOn || line.date > t.row.receivedOn) t.row.receivedOn = line.date;
    } else {
      const k = monthKey(line.date);
      t.prior.set(k, (t.prior.get(k) ?? 0) + line.amount);
    }
  }

  const rows: RentRow[] = [];
  for (const { row, prior } of tallies.values()) {
    const latest = [...prior.keys()].sort((a, b) => b - a)[0];
    row.expected = latest === undefined ? 0 : Math.max(prior.get(latest)!, 0);
    if (row.expected === 0 && row.received === 0) continue;
    row.status = row.received <= 0 ? "unpaid" : row.received < row.expected ? "partial" : "paid";
    rows.push(row);
  }
  rows.sort((a, b) => a.property.localeCompare(b.property) || a.name.localeCompare(b.name));

  return {
    rows,
    expected: rows.reduce((s, r) => s + r.expected, 0),
    received: rows.reduce((s, r) => s + r.received, 0),
    outstanding: rows.filter((r) => r.status !== "paid").length,
  };
}

/** Reconciled accounts whose last statement is more than `days` old. */
export function staleReconciliations<T extends { lastStatementDate: Date }>(
  accounts: T[],
  today: Date,
  days = 45
): T[] {
  const cutoff = today.getTime() - days * DAY_MS;
  return accounts.filter((a) => a.lastStatementDate.getTime() < cutoff);
}

/** Unpaid bills that are overdue or fall due within `days`. */
export function billsDueSoon<T extends { dueDate: Date; open: number }>(bills: T[], today: Date, days = 14) {
  const horizon = today.getTime() + days * DAY_MS;
  const due = bills.filter((b) => b.open > 0 && b.dueDate.getTime() <= horizon);
  return {
    count: due.length,
    overdue: due.filter((b) => b.dueDate.getTime() < today.getTime()).length,
    total: due.reduce((s, b) => s + b.open, 0),
  };
}
