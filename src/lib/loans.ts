/**
 * Pure amortization math, shared by server actions and client calculators.
 * All money values are integer cents; rates are annual percentages (e.g. 6.5).
 */

export type ScheduleRow = {
  n: number; // 1-based payment number
  date: Date;
  payment: number;
  interest: number;
  principal: number;
  balance: number; // after this payment
};

export function monthlyRate(annualRatePct: number): number {
  return annualRatePct / 100 / 12;
}

/** Standard fixed monthly payment for a fully amortizing loan. */
export function standardPayment(principal: number, annualRatePct: number, termMonths: number): number {
  const r = monthlyRate(annualRatePct);
  if (termMonths <= 0) return principal;
  if (r === 0) return Math.ceil(principal / termMonths);
  return Math.round((principal * r) / (1 - Math.pow(1 + r, -termMonths)));
}

export function addMonthsUTC(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * Project the remaining schedule from a balance. The final payment is clamped
 * to exactly pay off the loan. Returns [] if the payment doesn't cover interest.
 */
export function projectSchedule(opts: {
  balance: number;
  annualRatePct: number;
  payment: number;
  startDate: Date; // date of the first projected payment
  startIndex?: number; // payments already made
  maxMonths?: number;
}): ScheduleRow[] {
  const r = monthlyRate(opts.annualRatePct);
  const startIndex = opts.startIndex ?? 0;
  const maxMonths = opts.maxMonths ?? 600;
  const rows: ScheduleRow[] = [];
  let balance = opts.balance;
  for (let i = 0; balance > 0 && i < maxMonths; i++) {
    const interest = Math.round(balance * r);
    let principal = opts.payment - interest;
    if (principal <= 0) break; // payment never amortizes
    let payment = opts.payment;
    if (principal >= balance) {
      principal = balance;
      payment = principal + interest;
    }
    balance -= principal;
    rows.push({
      n: startIndex + i + 1,
      date: addMonthsUTC(opts.startDate, i),
      payment,
      interest,
      principal,
      balance,
    });
  }
  return rows;
}

export function totalInterest(rows: ScheduleRow[]): number {
  return rows.reduce((s, row) => s + row.interest, 0);
}

export type LoanLike = {
  principal: number;
  annualRate: number;
  payment: number;
  termMonths: number;
  firstPaymentDate: Date;
};

export type PaymentLike = { principal: number; interest: number; date?: Date };

export type DerivedPayment = {
  id: string;
  date: Date;
  principal: number;
  interest: number;
  extra: number;
  entryId: string | null;
};

type RawPaymentLine = { accountId: string; debit: number; credit: number };
export type RawLoanPayment = {
  id: string;
  date: Date;
  principal: number;
  interest: number;
  extra: number;
  entryId: string | null;
  entry: { status: string; date: Date; lines: RawPaymentLine[] } | null;
};

/**
 * The ledger is the source of truth: derive each payment's principal/interest
 * from its linked journal entry's lines (principal = debits to the loan's
 * liability account, interest = debits to the interest account). Edits made to
 * the entry in the register are reflected here. Falls back to the stored
 * snapshot only when no posted entry is linked; a voided entry counts as zero.
 */
export function derivePayments(
  loan: { liabilityAccountId: string; interestAccountId: string },
  raw: RawLoanPayment[]
): DerivedPayment[] {
  return raw
    .map((p): DerivedPayment => {
      if (p.entry && p.entry.status === "POSTED") {
        const sum = (accountId: string) =>
          p.entry!.lines
            .filter((l) => l.accountId === accountId)
            .reduce((s, l) => s + l.debit - l.credit, 0);
        return {
          id: p.id,
          date: p.entry.date,
          principal: sum(loan.liabilityAccountId),
          interest: sum(loan.interestAccountId),
          extra: p.extra,
          entryId: p.entryId,
        };
      }
      if (p.entry) {
        // entry exists but is voided — the payment no longer counts
        return { id: p.id, date: p.date, principal: 0, interest: 0, extra: p.extra, entryId: p.entryId };
      }
      return { id: p.id, date: p.date, principal: p.principal, interest: p.interest, extra: p.extra, entryId: p.entryId };
    })
    .sort((a, b) => +a.date - +b.date);
}

/**
 * What is still owed: original principal less the principal of every payment,
 * read from the ledger (see derivePayments). Anything that calculates the next
 * payment must start from this, never from the stored payment snapshots — a
 * snapshot goes stale when its entry is edited in the register.
 */
export function outstandingBalance(
  loan: { principal: number; liabilityAccountId: string; interestAccountId: string },
  raw: RawLoanPayment[]
): number {
  return loan.principal - derivePayments(loan, raw).reduce((s, p) => s + p.principal, 0);
}

/** Current position of a loan given its recorded payments. */
export function loanState(loan: LoanLike, payments: PaymentLike[]) {
  const paidPrincipal = payments.reduce((s, p) => s + p.principal, 0);
  const paidInterest = payments.reduce((s, p) => s + p.interest, 0);
  const balance = Math.max(0, loan.principal - paidPrincipal);
  // Next due is the regular monthly slot — anchored to the loan's payment day
  // from firstPaymentDate — that falls strictly after the latest recorded
  // payment. Anchoring (rather than "last payment + 1 month") means an off-cycle
  // or principal-only payment lowers the balance without dragging the projected
  // due dates off their normal day-of-month, and never collides with a recorded
  // payment even when the cadence has skipped or doubled-up months.
  const lastDate = payments.reduce<Date | null>(
    (max, p) => (p.date && (!max || p.date > max) ? p.date : max),
    null
  );
  let nextDate = loan.firstPaymentDate;
  for (let i = 1; lastDate && nextDate <= lastDate && i <= 1200; i++) {
    nextDate = addMonthsUTC(loan.firstPaymentDate, i);
  }
  const projected = projectSchedule({
    balance,
    annualRatePct: loan.annualRate,
    payment: loan.payment,
    startDate: nextDate,
    startIndex: payments.length,
  });
  const baseline = projectSchedule({
    balance: loan.principal,
    annualRatePct: loan.annualRate,
    payment: loan.payment,
    startDate: loan.firstPaymentDate,
  });
  const remainingInterest = totalInterest(projected);
  return {
    balance,
    paidPrincipal,
    paidInterest,
    nextDate,
    projected,
    baseline,
    remainingInterest,
    payoffDate: projected.length ? projected[projected.length - 1].date : null,
    isPaidOff: balance === 0,
  };
}

/** Split of the next regular payment at a given balance. */
export function nextPaymentSplit(balance: number, annualRatePct: number, payment: number) {
  const interest = Math.round(balance * monthlyRate(annualRatePct));
  const principal = Math.min(Math.max(payment - interest, 0), balance);
  return { interest, principal, total: principal >= balance ? balance + interest : payment };
}

export type LoanAccounts = { id: string; liabilityAccountId: string; interestAccountId: string };

/**
 * Recognise a loan payment in a set of entry lines (e.g. an imported bank row
 * split into principal and interest): a net debit to exactly one loan's
 * liability account. Returns the principal and interest paid, or null when the
 * lines don't pay down a loan — or when it is ambiguous which loan they pay
 * (two loans sharing a liability account, or two loans paid in one entry).
 */
export function loanPaymentFromLines(
  lines: { accountId: string; debit: number; credit: number }[],
  loans: LoanAccounts[]
): { loanId: string; principal: number; interest: number } | null {
  const net = (accountId: string) =>
    lines.filter((l) => l.accountId === accountId).reduce((s, l) => s + l.debit - l.credit, 0);
  const paid = loans.filter((loan) => net(loan.liabilityAccountId) > 0);
  if (paid.length !== 1) return null;
  const loan = paid[0];
  return {
    loanId: loan.id,
    principal: net(loan.liabilityAccountId),
    interest: Math.max(0, net(loan.interestAccountId)),
  };
}
