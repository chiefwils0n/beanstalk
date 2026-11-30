import { signedBalance } from "./types";
import { UNMAPPED_TAX_LINE } from "./taxByState";

/** The form revision whose line numbers this report follows. */
export const FORM_8825_REVISION = "Rev. December 2025";

export type Form8825Kind = "INCOME" | "EXPENSE";

/** Per-property lines of Form 8825, in form order (15 and 16 are reserved). */
export const FORM_8825_LINES: { line: string; label: string; kind: Form8825Kind }[] = [
  { line: "2a", label: "Gross rents", kind: "INCOME" },
  { line: "2b", label: "Other income related to rental real estate activity", kind: "INCOME" },
  { line: "3", label: "Advertising", kind: "EXPENSE" },
  { line: "4", label: "Auto and travel", kind: "EXPENSE" },
  { line: "5", label: "Cleaning and maintenance", kind: "EXPENSE" },
  { line: "6", label: "Commissions", kind: "EXPENSE" },
  { line: "7", label: "Insurance", kind: "EXPENSE" },
  { line: "8", label: "Interest", kind: "EXPENSE" },
  { line: "9", label: "Legal and other professional fees", kind: "EXPENSE" },
  { line: "10", label: "Real estate taxes", kind: "EXPENSE" },
  { line: "11", label: "Repairs", kind: "EXPENSE" },
  { line: "12", label: "Utilities", kind: "EXPENSE" },
  { line: "13", label: "Wages and salaries", kind: "EXPENSE" },
  { line: "14", label: "Depreciation", kind: "EXPENSE" },
  { line: "17", label: "Other deductions (Schedule A (Form 8825))", kind: "EXPENSE" },
];

const KIND_BY_LINE = new Map(FORM_8825_LINES.map((l) => [l.line, l.kind]));

/** Schedule E expense line → Form 8825 line (both describe rental real estate). */
const SCH_E_TO_8825: Record<string, string> = {
  "5": "3", // Advertising
  "6": "4", // Auto and travel
  "7": "5", // Cleaning and maintenance
  "8": "6", // Commissions
  "9": "7", // Insurance
  "10": "9", // Legal and other professional fees
  "11": "17", // Management fees — no line of their own on 8825
  "12": "8", // Mortgage interest
  "13": "8", // Other interest
  "14": "11", // Repairs
  "15": "17", // Supplies — no line of their own on 8825
  "16": "10", // Taxes
  "17": "12", // Utilities
  "18": "14", // Depreciation
  "19": "17", // Other
};

/**
 * Which Form 8825 line an account's tax-line label belongs on, or null when it
 * isn't rental real estate activity. An explicit "8825 Line N" label wins;
 * otherwise a Schedule E label ("Repairs (Sch E Line 14)") is translated.
 */
export function form8825LineOf(taxLine: string | null | undefined, type: string): string | null {
  if (!taxLine || (type !== "INCOME" && type !== "EXPENSE")) return null;
  const explicit = /8825\D*?line\s*(\d{1,2}[ab]?)/i.exec(taxLine);
  if (explicit) {
    const line = explicit[1].toLowerCase() === "2" ? "2a" : explicit[1].toLowerCase();
    return KIND_BY_LINE.get(line) === type ? line : null;
  }
  const schE = /sch(?:edule)?\.?\s*e\b.*?line\s*(\d{1,2})/i.exec(taxLine);
  if (!schE) return null;
  if (type === "INCOME") {
    if (schE[1] !== "3") return null; // Sch E line 4 is royalties, not rents
    return /^\s*other\b/i.test(taxLine) ? "2b" : "2a";
  }
  return SCH_E_TO_8825[schE[1]] ?? null;
}

/** Column key for lines with no class. */
export const NO_CLASS_KEY = "__none__";

type AccountLike = { id: string; code: string | null; name: string; type: string; taxLine: string | null };
type LineLike = { accountId: string; classId: string | null; debit: number; credit: number };
type ClassLike = { id: string; name: string };

export type Form8825Column = { key: string; name: string };
export type Form8825AccountRow<A> = { account: A; values: Record<string, number>; total: number };
export type Form8825Line<A> = {
  line: string;
  label: string;
  kind: Form8825Kind;
  values: Record<string, number>;
  total: number;
  accounts: Form8825AccountRow<A>[];
};
export type Form8825OtherGroup<A> = {
  taxLine: string;
  values: Record<string, number>;
  total: number;
  accounts: Form8825AccountRow<A>[];
};

/**
 * Rental real estate income and expenses laid out like Form 8825: one column
 * per class (property), one row per form line. Income/expense activity that
 * doesn't belong on the form is returned separately so the whole thing still
 * ties to the P&L. Pure — the caller supplies the rows.
 */
export function buildForm8825<A extends AccountLike>(input: {
  accounts: A[];
  lines: LineLike[];
  classes: ClassLike[];
}) {
  const { accounts, lines, classes } = input;
  const acctById = new Map(accounts.map((a) => [a.id, a]));

  const own = new Map<string, Record<string, number>>();
  const usedKeys = new Set<string>();
  for (const line of lines) {
    const acct = acctById.get(line.accountId);
    if (!acct || (acct.type !== "INCOME" && acct.type !== "EXPENSE")) continue;
    const signed = signedBalance(acct.type, line.debit, line.credit);
    if (signed === 0) continue;
    const key = line.classId ?? NO_CLASS_KEY;
    const row = own.get(acct.id) ?? {};
    row[key] = (row[key] ?? 0) + signed;
    own.set(acct.id, row);
    usedKeys.add(key);
  }

  const columns: Form8825Column[] = classes
    .filter((c) => usedKeys.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ key: c.id, name: c.name }));
  // Lines whose class no longer exists fall in with the unclassified ones.
  const known = new Set(columns.map((c) => c.key));
  const hasNoClass = [...usedKeys].some((k) => !known.has(k));
  if (hasNoClass) columns.push({ key: NO_CLASS_KEY, name: "Unclassified" });
  const colKeys = columns.map((c) => c.key);
  const zeros = () => Object.fromEntries(colKeys.map((k) => [k, 0])) as Record<string, number>;

  const rowFor = (account: A): Form8825AccountRow<A> | null => {
    const raw = own.get(account.id);
    if (!raw) return null;
    const values = zeros();
    for (const [key, amount] of Object.entries(raw)) values[known.has(key) ? key : NO_CLASS_KEY] += amount;
    if (colKeys.every((k) => values[k] === 0)) return null;
    return { account, values, total: colKeys.reduce((s, k) => s + values[k], 0) };
  };

  const formLines: Form8825Line<A>[] = FORM_8825_LINES.map((l) => ({
    ...l,
    values: zeros(),
    total: 0,
    accounts: [],
  }));
  const lineByNo = new Map(formLines.map((l) => [l.line, l]));
  const otherGroups = new Map<string, Form8825OtherGroup<A> & { type: string }>();

  const sorted = [...accounts].sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));
  for (const account of sorted) {
    const row = rowFor(account);
    if (!row) continue;
    const lineNo = form8825LineOf(account.taxLine, account.type);
    const target =
      (lineNo && lineByNo.get(lineNo)) ||
      (() => {
        const label = account.taxLine ?? UNMAPPED_TAX_LINE;
        const mapKey = `${account.type}:${label}`;
        let g = otherGroups.get(mapKey);
        if (!g) {
          g = { type: account.type, taxLine: label, values: zeros(), total: 0, accounts: [] };
          otherGroups.set(mapKey, g);
        }
        return g;
      })();
    for (const k of colKeys) target.values[k] += row.values[k];
    target.total += row.total;
    target.accounts.push(row);
  }

  const sum = (rows: { values: Record<string, number> }[]) => {
    const totals = zeros();
    for (const r of rows) for (const k of colKeys) totals[k] += r.values[k];
    return totals;
  };
  const grand = (totals: Record<string, number>) => colKeys.reduce((s, k) => s + totals[k], 0);
  const minus = (a: Record<string, number>, b: Record<string, number>) => {
    const out = zeros();
    for (const k of colKeys) out[k] = a[k] - b[k];
    return out;
  };

  const incomeLines = formLines.filter((l) => l.kind === "INCOME");
  const expenseLines = formLines.filter((l) => l.kind === "EXPENSE");
  const incomeTotals = sum(incomeLines); // line 2c
  const expenseTotals = sum(expenseLines); // line 18
  const netTotals = minus(incomeTotals, expenseTotals); // line 19

  const byTaxLine = (type: string) =>
    [...otherGroups.values()]
      .filter((g) => g.type === type)
      .map((g) => ({ taxLine: g.taxLine, values: g.values, total: g.total, accounts: g.accounts }))
      .sort((a, b) => a.taxLine.localeCompare(b.taxLine));
  const otherIncome = byTaxLine("INCOME");
  const otherExpenses = byTaxLine("EXPENSE");
  const otherIncomeTotals = sum(otherIncome);
  const otherExpenseTotals = sum(otherExpenses);
  const otherNetTotals = minus(otherIncomeTotals, otherExpenseTotals);

  const overallNetTotals = zeros();
  for (const k of colKeys) overallNetTotals[k] = netTotals[k] + otherNetTotals[k];

  return {
    columns,
    incomeLines,
    expenseLines,
    /** Line 2c per property; the grand total is line 20a. */
    incomeTotals,
    totalIncome: grand(incomeTotals),
    /** Line 18 per property; the grand total is line 20b. */
    expenseTotals,
    totalExpenses: grand(expenseTotals),
    /** Line 19 per property. */
    netTotals,
    net: grand(netTotals),
    /** Income/expense activity whose tax line isn't a Form 8825 line. */
    other: {
      incomeGroups: otherIncome,
      expenseGroups: otherExpenses,
      incomeTotals: otherIncomeTotals,
      expenseTotals: otherExpenseTotals,
      netTotals: otherNetTotals,
      totalIncome: grand(otherIncomeTotals),
      totalExpenses: grand(otherExpenseTotals),
      net: grand(otherNetTotals),
      hasActivity: otherIncome.length + otherExpenses.length > 0,
    },
    /** Form 8825 net plus the other activity — equals the P&L net income. */
    overallNetTotals,
    overallNet: grand(overallNetTotals),
  };
}
