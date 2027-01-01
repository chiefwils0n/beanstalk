import { formatMoney } from "./money";
import { signedBalance } from "./types";
import { normalizeState } from "./taxByState";

type AccountLike = { id: string; code: string | null; name: string; type: string; taxLine: string | null };
type LineLike = { accountId: string; classId: string | null; contactId: string | null; debit: number; credit: number };
type ClassLike = { id: string; name: string; state: string | null };

export type ReadinessRow = {
  label: string;
  detail?: string;
  /** Cents; omitted when the row has no amount. */
  amount?: number;
  /** Where to fix it. */
  link?: { kind: "ledger"; accountId: string; classId?: string } | { kind: "account"; accountId: string } | { kind: "page"; href: string };
};

export type ReadinessCheck = {
  id: string;
  title: string;
  /** "ok" = nothing to do, "review" = worth a look before filing, "info" = context only. */
  status: "ok" | "review" | "info";
  summary: string;
  rows: ReadinessRow[];
};

/** Catch-all accounts that shouldn't carry activity into a tax return unexamined. */
const CATCH_ALL = /uncategori[sz]ed|ask my accountant|unapplied|reconciliation discrepanc|suspense/i;

/** Monthly entries are rounded, so a property can be a few dollars off its schedule for the year. */
const DEPRECIATION_TOLERANCE = 500; // cents

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const label = (a: AccountLike) => `${a.code ? a.code + " " : ""}${a.name}`;

/**
 * Pre-filing checklist for a tax year: the data gaps that make the tax reports
 * wrong or incomplete. Pure — the caller supplies the year's posted lines.
 */
export function buildTaxReadiness(input: {
  year: number;
  accounts: AccountLike[];
  lines: LineLike[];
  classes: ClassLike[];
  /** Latest finished reconciliation per reconciled account. */
  reconciliations: { accountId: string; lastStatementDate: Date }[];
  lockDate: Date | null;
  /** The fixed asset schedule against the ledger, per class (amounts in cents). */
  depreciation: {
    assetCount: number;
    groups: { name: string; current: number; ledger: number; difference: number }[];
  };
  /** False while the year is still running, when its depreciation isn't all booked yet. */
  yearEnded: boolean;
}): ReadinessCheck[] {
  const { year, accounts, lines, classes, reconciliations, lockDate, depreciation, yearEnded } = input;
  const acctById = new Map(accounts.map((a) => [a.id, a]));
  const yearEnd = new Date(Date.UTC(year, 11, 31));
  const isPnl = (a: AccountLike) => a.type === "INCOME" || a.type === "EXPENSE";

  type Tally = { count: number; amount: number };
  const tally = () => new Map<string, Tally>();
  const add = (map: Map<string, Tally>, key: string, amount: number) => {
    const t = map.get(key) ?? { count: 0, amount: 0 };
    t.count += 1;
    t.amount += amount;
    map.set(key, t);
  };

  const noClass = tally();
  const noContact = tally();
  const activity = tally();
  const usedClassIds = new Set<string>();
  for (const line of lines) {
    const acct = acctById.get(line.accountId);
    if (!acct) continue;
    const signed = signedBalance(acct.type, line.debit, line.credit);
    add(activity, acct.id, signed);
    if (!isPnl(acct)) continue;
    if (line.classId) usedClassIds.add(line.classId);
    else add(noClass, acct.id, signed);
    // Depreciation is a book entry with no payee, so it is never missing a contact.
    if (acct.type === "EXPENSE" && !line.contactId && !/depreciation|amortization/i.test(acct.name)) {
      add(noContact, acct.id, signed);
    }
  }

  const byAccount = (map: Map<string, Tally>, link: (a: AccountLike) => ReadinessRow["link"]): ReadinessRow[] =>
    [...map.entries()]
      .map(([id, t]) => ({ acct: acctById.get(id)!, t }))
      .sort((a, b) => label(a.acct).localeCompare(label(b.acct)))
      .map(({ acct, t }) => ({ label: label(acct), detail: plural(t.count, "line"), amount: t.amount, link: link(acct) }));
  const count = (map: Map<string, Tally>) => [...map.values()].reduce((s, t) => s + t.count, 0);

  const checks: ReadinessCheck[] = [];

  // 1. Income/expense lines with no class — they can't be assigned to a property or state.
  const noClassCount = count(noClass);
  checks.push({
    id: "no-class",
    title: "Income and expense lines with no class",
    status: noClassCount ? "review" : "ok",
    summary: noClassCount
      ? `${plural(noClassCount, "line")} can't be assigned to a property or state.`
      : "Every income and expense line has a class.",
    rows: byAccount(noClass, (a) => ({ kind: "ledger", accountId: a.id, classId: "none" })),
  });

  // 2. Income/expense accounts with activity but no tax line.
  const unmapped = accounts
    .filter((a) => isPnl(a) && !a.taxLine && (activity.get(a.id)?.amount ?? 0) !== 0)
    .sort((a, b) => label(a).localeCompare(label(b)));
  checks.push({
    id: "no-tax-line",
    title: "Accounts with activity and no tax line",
    status: unmapped.length ? "review" : "ok",
    summary: unmapped.length
      ? `${plural(unmapped.length, "account")} will show as unmapped on the tax reports.`
      : "Every income and expense account with activity has a tax line.",
    rows: unmapped.map((a) => ({
      label: label(a),
      amount: activity.get(a.id)!.amount,
      link: { kind: "account", accountId: a.id },
    })),
  });

  // 3. Activity sitting in catch-all accounts.
  const catchAll = accounts
    .filter((a) => CATCH_ALL.test(a.name) && (activity.get(a.id)?.count ?? 0) > 0)
    .sort((a, b) => label(a).localeCompare(label(b)));
  checks.push({
    id: "catch-all",
    title: "Activity in catch-all accounts",
    status: catchAll.length ? "review" : "ok",
    summary: catchAll.length
      ? `${plural(catchAll.length, "catch-all account")} had postings this year; recategorize before filing.`
      : "Nothing was posted to uncategorized or ask-my-accountant accounts.",
    rows: catchAll.map((a) => ({
      label: label(a),
      detail: plural(activity.get(a.id)!.count, "line"),
      amount: activity.get(a.id)!.amount,
      link: { kind: "ledger", accountId: a.id },
    })),
  });

  // 4. Classes with activity and no state.
  const noState = classes
    .filter((c) => usedClassIds.has(c.id) && !normalizeState(c.state))
    .sort((a, b) => a.name.localeCompare(b.name));
  checks.push({
    id: "class-state",
    title: "Classes with no state",
    status: noState.length ? "review" : "ok",
    summary: noState.length
      ? `${plural(noState.length, "class")} with activity ${noState.length === 1 ? "has" : "have"} no state, so that activity shows as "No state" on the Tax Summary by State.`
      : "Every class with activity has a state.",
    rows: noState.map((c) => ({ label: c.name, link: { kind: "page", href: "/settings/classes" } })),
  });

  // 5. Reconciled accounts whose last statement is before year end.
  const behind = reconciliations
    .filter((r) => r.lastStatementDate < yearEnd && acctById.has(r.accountId))
    .map((r) => ({ acct: acctById.get(r.accountId)!, last: r.lastStatementDate }))
    .sort((a, b) => label(a.acct).localeCompare(label(b.acct)));
  checks.push({
    id: "reconciliation",
    title: `Accounts not reconciled through December 31, ${year}`,
    status: behind.length ? "review" : "ok",
    summary: behind.length
      ? `${plural(behind.length, "account")} last reconciled before year end.`
      : reconciliations.length
        ? "Every account you reconcile is reconciled through year end."
        : "No accounts have been reconciled yet.",
    rows: behind.map(({ acct, last }) => ({
      label: label(acct),
      detail: `last statement ${last.toISOString().slice(0, 10)}`,
      link: { kind: "page", href: "/reconcile" },
    })),
  });

  // 6. Expense lines with no contact — these can't count toward a vendor's 1099 total.
  const noContactCount = count(noContact);
  checks.push({
    id: "no-contact",
    title: "Expense lines with no contact",
    status: noContactCount ? "info" : "ok",
    summary: noContactCount
      ? `${plural(noContactCount, "expense line")} have no vendor, so they can't count toward anyone's 1099 total.`
      : "Every expense line has a contact.",
    rows: byAccount(noContact, (a) => ({ kind: "ledger", accountId: a.id })),
  });

  // 7. Depreciation booked per class against the fixed asset schedule.
  const offSchedule = depreciation.groups.filter((g) => Math.abs(g.difference) >= DEPRECIATION_TOLERANCE);
  const canCompare = depreciation.assetCount > 0 && yearEnded;
  const tolerance = formatMoney(DEPRECIATION_TOLERANCE);
  checks.push({
    id: "depreciation",
    title: "Depreciation booked vs. the asset schedule",
    status: canCompare ? (offSchedule.length ? "review" : "ok") : "info",
    summary:
      depreciation.assetCount === 0
        ? "No fixed assets are set up for this year, so there is no schedule to compare with."
        : !yearEnded
          ? `${year} isn't over, so its depreciation isn't all booked yet. This is compared after December 31.`
          : offSchedule.length
            ? `${offSchedule.length === 1 ? "1 class is" : `${offSchedule.length} classes are`} off by ${tolerance} or more. A negative amount means too little was booked; look for missing monthly entries.`
            : `Every class is within ${tolerance} of its schedule; small differences are rounding.`,
    rows: canCompare
      ? offSchedule.map((g) => ({
          label: g.name,
          detail: `booked ${formatMoney(g.ledger)}, schedule ${formatMoney(g.current)}`,
          amount: g.difference,
          link: { kind: "page", href: `/reports/fixed-assets?year=${year}` },
        }))
      : [],
  });

  // 8. Whether the year is closed.
  const closed = !!lockDate && lockDate >= yearEnd;
  checks.push({
    id: "closing-date",
    title: "Closing date",
    status: closed ? "ok" : "info",
    summary: closed
      ? `Books are closed through ${lockDate!.toISOString().slice(0, 10)}.`
      : `${year} is still open to edits. Set the closing date to December 31, ${year} once the return is filed.`,
    rows: closed ? [] : [{ label: "Set closing date", link: { kind: "page", href: "/settings/closing" } }],
  });

  return checks;
}
