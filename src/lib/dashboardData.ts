import "server-only";
import { prisma } from "./db";
import { getBalances, profitAndLossByClass, taxReadiness } from "./accounting";
import { cashAccountIds, openBills } from "./reports";
import { signedBalance } from "./types";
import { form8825LineOf } from "./form8825";
import { billsDueSoon, buildRentStatus, staleReconciliations, type RentLine } from "./dashboard";

/** Loans that aren't in the loan tracker still shouldn't count as bank or card accounts. */
function isDebtAccountName(name: string): boolean {
  return /\b(loan|mortgage|note payable|notes payable|line of credit|heloc)\b/i.test(name);
}

/** How many months of history decide who is expected to pay rent this month. */
const RENT_LOOKBACK_MONTHS = 3;

/** Bank balances with the date each account was last reconciled. */
export async function cashOnHand(businessId: string, today: Date) {
  const [ids, balances, recs] = await Promise.all([
    cashAccountIds(businessId),
    getBalances(businessId, { to: today }),
    prisma.reconciliation.groupBy({ by: ["accountId"], where: { businessId }, _max: { statementDate: true } }),
  ]);
  const accounts = await prisma.account.findMany({
    where: { id: { in: [...ids] }, isArchived: false },
    orderBy: [{ code: "asc" }, { name: "asc" }],
  });
  const lastReconciled = new Map(recs.map((r) => [r.accountId, r._max.statementDate]));
  const rows = accounts
    .map((account) => {
      const raw = balances.get(account.id) ?? { debit: 0, credit: 0 };
      return {
        account,
        balance: signedBalance(account.type, raw.debit, raw.credit),
        lastReconciled: lastReconciled.get(account.id) ?? null,
      };
    })
    // Header and clearing accounts that hold nothing and were never reconciled are noise.
    .filter((r) => r.balance !== 0 || r.lastReconciled);
  return { rows, total: rows.reduce((s, r) => s + r.balance, 0) };
}

/** Income, expenses and net per class for the month and the year to date. */
export async function propertyScorecard(businessId: string, monthStart: Date, yearStart: Date, today: Date) {
  const [mtd, ytd] = await Promise.all([
    profitAndLossByClass(businessId, monthStart, today),
    profitAndLossByClass(businessId, yearStart, today),
  ]);
  const rows = ytd.columns.map((col) => ({
    key: col.key,
    name: col.name,
    mtd: {
      income: mtd.incomeTotals[col.key] ?? 0,
      expenses: mtd.expenseTotals[col.key] ?? 0,
      net: mtd.netTotals[col.key] ?? 0,
    },
    ytd: {
      income: ytd.incomeTotals[col.key],
      expenses: ytd.expenseTotals[col.key],
      net: ytd.netTotals[col.key],
    },
  }));
  return {
    rows,
    mtd: { income: mtd.totalIncome, expenses: mtd.totalExpenses, net: mtd.netIncome },
    ytd: { income: ytd.totalIncome, expenses: ytd.totalExpenses, net: ytd.netIncome },
  };
}

/** Rent received per tenant for the month, against what recent months brought in. */
export async function rentThisMonth(businessId: string, monthStart: Date) {
  const incomeAccounts = await prisma.account.findMany({ where: { businessId, type: "INCOME" } });
  // Rent accounts: tax line maps to Form 8825 gross rents, or the name says so.
  const rentIds = incomeAccounts
    .filter((a) => form8825LineOf(a.taxLine, a.type) === "2a" || /\brent(al|s)?\b/i.test(a.name))
    .map((a) => a.id);
  const from = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - RENT_LOOKBACK_MONTHS, 1));
  const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0));
  const lines = await prisma.journalLine.findMany({
    where: {
      accountId: { in: rentIds },
      entry: { businessId, status: "POSTED", date: { gte: from, lte: monthEnd } },
    },
    select: {
      debit: true,
      credit: true,
      contactId: true,
      contact: { select: { name: true } },
      class: { select: { name: true } },
      entry: { select: { date: true } },
    },
  });
  const rentLines: RentLine[] = lines.map((l) => ({
    contactId: l.contactId,
    contactName: l.contact?.name ?? null,
    className: l.class?.name ?? null,
    date: l.entry.date,
    amount: l.credit - l.debit,
  }));
  return { ...buildRentStatus(rentLines, monthStart), hasRentAccounts: rentIds.length > 0 };
}

export type AttentionItem = { key: string; text: string; href: string };

/** Short list of things worth fixing, each linking to where it is fixed. */
export async function needsAttention(businessId: string, today: Date, lockDate: Date | null): Promise<AttentionItem[]> {
  const year = today.getUTCFullYear();
  const [checks, recs, bills, loans] = await Promise.all([
    taxReadiness(businessId, year, lockDate),
    prisma.reconciliation.groupBy({ by: ["accountId"], where: { businessId }, _max: { statementDate: true } }),
    openBills(businessId, today),
    prisma.loan.findMany({ where: { businessId }, select: { liabilityAccountId: true } }),
  ]);
  const items: AttentionItem[] = [];
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const readinessHref = `/reports/tax-readiness?year=${year}`;
  const check = (id: string) => checks.find((c) => c.id === id && c.status === "review");
  const noClass = check("no-class");
  if (noClass) {
    const n = noClass.rows.reduce((s, r) => s + Number(/^\d+/.exec(r.detail ?? "")?.[0] ?? 0), 0);
    items.push({ key: "no-class", text: `${plural(n, "income or expense line")} in ${year} with no class`, href: readinessHref });
  }
  const noTaxLine = check("no-tax-line");
  if (noTaxLine) {
    items.push({ key: "no-tax-line", text: `${plural(noTaxLine.rows.length, "account")} with ${year} activity and no tax line`, href: readinessHref });
  }
  const catchAll = check("catch-all");
  if (catchAll) {
    items.push({ key: "catch-all", text: `${plural(catchAll.rows.length, "catch-all account")} with ${year} postings to recategorize`, href: readinessHref });
  }

  // Bank and card accounts only: a loan balance is tracked by its payment
  // schedule, so a mortgage reconciled once shouldn't nag forever.
  const loanAccountIds = new Set(loans.map((l) => l.liabilityAccountId));
  const stale = staleReconciliations(
    recs
      .filter((r) => r._max.statementDate && !loanAccountIds.has(r.accountId))
      .map((r) => ({ accountId: r.accountId, lastStatementDate: r._max.statementDate! })),
    today
  );
  if (stale.length) {
    const names = (
      await prisma.account.findMany({
        where: { id: { in: stale.map((s) => s.accountId) }, isArchived: false },
        orderBy: { code: "asc" },
        select: { name: true },
      })
    ).filter((a) => !isDebtAccountName(a.name));
    if (names.length) {
      items.push({
        key: "reconcile",
        text: `${plural(names.length, "account")} not reconciled in over 45 days: ${names.map((a) => a.name).join(", ")}`,
        href: "/reconcile",
      });
    }
  }

  const due = billsDueSoon(bills, today);
  if (due.count) {
    items.push({
      key: "bills",
      text: `${plural(due.count, "unpaid bill")} due within 14 days${due.overdue ? ` (${due.overdue} overdue)` : ""}`,
      href: "/bills",
    });
  }
  return items;
}
