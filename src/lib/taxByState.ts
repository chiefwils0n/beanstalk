import { signedBalance } from "./types";

/** Two-letter codes for the class "state" picker and input validation. */
export const US_STATES: [code: string, name: string][] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"],
  ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
  ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
  ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"],
  ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"],
  ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

const STATE_CODES = new Set(US_STATES.map(([code]) => code));

/** Normalise user input to a known two-letter state code, or null. */
export function normalizeState(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toUpperCase();
  return STATE_CODES.has(code) ? code : null;
}

/** Column key for activity whose class has no state (or that has no class). */
export const NO_STATE_KEY = "__nostate__";
export const UNMAPPED_TAX_LINE = "Unmapped — review with your accountant";

/**
 * What to do with activity that isn't tied to a state:
 *  - "none":   show it in its own "No state" column.
 *  - "income": spread it across the states in proportion to each state's income.
 */
export type TaxAllocation = "none" | "income";

type AccountLike = { id: string; code: string | null; name: string; type: string; taxLine: string | null };
type LineLike = { accountId: string; classId: string | null; debit: number; credit: number };
type ClassLike = { id: string; name: string; state: string | null };

export type StateColumn = {
  key: string;
  label: string;
  /** Names of the classes feeding this column ("Unclassified" for lines with no class). */
  sources: string[];
  /**
   * Set when the column is exactly one class (or only unclassified lines, as
   * "none") and nothing was allocated into it — its cells can then drill to
   * the General Ledger filtered by that class.
   */
  drillClassId?: string;
};

export type StateTaxRow<A> = { account: A; values: Record<string, number>; total: number };

export type StateTaxGroup<A> = {
  taxLine: string;
  values: Record<string, number>;
  total: number;
  accounts: StateTaxRow<A>[];
};

/**
 * Split `amount` (cents, may be negative) across `weights` so the parts sum
 * exactly to `amount`. Leftover cents go to the heaviest weights first.
 */
export function splitByWeights(amount: number, weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return weights.map(() => 0);
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const parts = weights.map((w) => Math.floor((abs * w) / total));
  let remainder = abs - parts.reduce((s, p) => s + p, 0);
  const order = weights.map((w, i) => [w, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0; remainder > 0; i = (i + 1) % order.length, remainder--) parts[order[i][1]] += 1;
  return parts.map((p) => (p === 0 ? 0 : sign * p));
}

/**
 * Tax summary (income/expense accounts grouped by tax line) with one column per
 * state, taken from each line's class. Pure — the caller supplies the rows.
 */
export function buildTaxSummaryByState<A extends AccountLike>(input: {
  accounts: A[];
  lines: LineLike[];
  classes: ClassLike[];
  allocate?: TaxAllocation;
}) {
  const { accounts, lines, classes, allocate = "none" } = input;
  const acctById = new Map(accounts.map((a) => [a.id, a]));
  const classById = new Map(classes.map((c) => [c.id, c]));

  // Signed amount per account per column, and which classes feed each column.
  const own = new Map<string, Record<string, number>>();
  const sources = new Map<string, Map<string, string>>();
  for (const line of lines) {
    const acct = acctById.get(line.accountId);
    if (!acct || (acct.type !== "INCOME" && acct.type !== "EXPENSE")) continue;
    const signed = signedBalance(acct.type, line.debit, line.credit);
    if (signed === 0) continue;
    const cls = line.classId ? classById.get(line.classId) : undefined;
    const key = normalizeState(cls?.state) ?? NO_STATE_KEY;
    const row = own.get(acct.id) ?? {};
    row[key] = (row[key] ?? 0) + signed;
    own.set(acct.id, row);
    const src = sources.get(key) ?? new Map<string, string>();
    src.set(cls ? cls.id : "none", cls ? cls.name : "Unclassified");
    sources.set(key, src);
  }

  const stateKeys = [...sources.keys()].filter((k) => k !== NO_STATE_KEY).sort();
  const hasNoState = sources.has(NO_STATE_KEY);

  // Each state's share of income — the basis for spreading no-state activity.
  const incomeByState = stateKeys.map((key) => {
    let sum = 0;
    for (const [accountId, row] of own) {
      if (acctById.get(accountId)!.type === "INCOME") sum += row[key] ?? 0;
    }
    return Math.max(sum, 0);
  });
  const basisTotal = incomeByState.reduce((s, v) => s + v, 0);
  const unassignedNet = [...own].reduce((s, [accountId, row]) => {
    const amount = row[NO_STATE_KEY] ?? 0;
    return s + (acctById.get(accountId)!.type === "INCOME" ? amount : -amount);
  }, 0);

  const allocated = allocate === "income" && hasNoState && basisTotal > 0;
  if (allocated) {
    for (const row of own.values()) {
      const amount = row[NO_STATE_KEY] ?? 0;
      delete row[NO_STATE_KEY];
      if (amount === 0) continue;
      splitByWeights(amount, incomeByState).forEach((part, i) => {
        row[stateKeys[i]] = (row[stateKeys[i]] ?? 0) + part;
      });
    }
  }

  const columnFor = (key: string, label: string): StateColumn => {
    const src = sources.get(key)!;
    return {
      key,
      label,
      sources: [...src.values()].sort((a, b) => a.localeCompare(b)),
      drillClassId: !allocated && src.size === 1 ? [...src.keys()][0] : undefined,
    };
  };
  const columns: StateColumn[] = stateKeys.map((key) => columnFor(key, key));
  if (hasNoState && !allocated) columns.push(columnFor(NO_STATE_KEY, "No state"));
  const colKeys = columns.map((c) => c.key);
  const zeros = () => Object.fromEntries(colKeys.map((k) => [k, 0])) as Record<string, number>;

  const group = (type: string): StateTaxGroup<A>[] => {
    const groups = new Map<string, StateTaxGroup<A>>();
    const typeAccounts = accounts
      .filter((a) => a.type === type)
      .sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));
    for (const account of typeAccounts) {
      const row = own.get(account.id);
      if (!row) continue;
      const values = zeros();
      for (const k of colKeys) values[k] = row[k] ?? 0;
      if (colKeys.every((k) => values[k] === 0)) continue;
      const total = colKeys.reduce((s, k) => s + values[k], 0);
      const key = account.taxLine ?? UNMAPPED_TAX_LINE;
      const g = groups.get(key) ?? { taxLine: key, values: zeros(), total: 0, accounts: [] };
      for (const k of colKeys) g.values[k] += values[k];
      g.total += total;
      g.accounts.push({ account, values, total });
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.taxLine.localeCompare(b.taxLine));
  };

  const incomeGroups = group("INCOME");
  const expenseGroups = group("EXPENSE");
  const sumGroups = (groups: StateTaxGroup<A>[]) => {
    const totals = zeros();
    for (const g of groups) for (const k of colKeys) totals[k] += g.values[k];
    return totals;
  };
  const incomeTotals = sumGroups(incomeGroups);
  const expenseTotals = sumGroups(expenseGroups);
  const netTotals = zeros();
  for (const k of colKeys) netTotals[k] = incomeTotals[k] - expenseTotals[k];
  const totalIncome = incomeGroups.reduce((s, g) => s + g.total, 0);
  const totalExpenses = expenseGroups.reduce((s, g) => s + g.total, 0);

  return {
    columns,
    incomeGroups,
    expenseGroups,
    incomeTotals,
    expenseTotals,
    netTotals,
    totalIncome,
    totalExpenses,
    netProfit: totalIncome - totalExpenses,
    /** True when no-state activity was spread across the state columns. */
    allocated,
    /** Each state's share of income (0–1) used for the spread; empty when not allocated. */
    shares: allocated
      ? Object.fromEntries(stateKeys.map((k, i) => [k, incomeByState[i] / basisTotal]))
      : ({} as Record<string, number>),
    /** Net (income − expenses) of the activity not tied to a state, before any spread. */
    unassignedNet,
    /** False when no class with activity has a state set. */
    hasStates: stateKeys.length > 0,
  };
}
