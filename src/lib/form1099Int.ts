// Interest paid to each payee in a year, from the ledger — the figure that
// goes in box 1 of a Form 1099-INT. Pure: the caller supplies the rows.

type AccountLike = { id: string; code: string | null; name: string; type: string; taxLine: string | null };
type LineLike = {
  accountId: string;
  contactId: string | null;
  debit: number;
  credit: number;
  date: Date;
  memo: string;
};
type ContactLike = { id: string; name: string };

/** Expense accounts that record interest paid: "interest" in the name or the tax line. */
export function isInterestAccount(account: AccountLike): boolean {
  return account.type === "EXPENSE" && /interest/i.test(`${account.name} ${account.taxLine ?? ""}`);
}

export type InterestPayment = { date: Date; memo: string; accountName: string; amount: number };
export type InterestPayee<C> = { contact: C; total: number; payments: InterestPayment[] };

export function buildInterestByPayee<C extends ContactLike>(input: {
  accounts: AccountLike[];
  lines: LineLike[];
  contacts: C[];
}) {
  const interestAccounts = input.accounts.filter(isInterestAccount);
  const acctById = new Map(interestAccounts.map((a) => [a.id, a]));
  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const payees = new Map<string, InterestPayee<C>>();
  const unassigned = { total: 0, count: 0 };

  for (const line of input.lines) {
    const account = acctById.get(line.accountId);
    if (!account) continue;
    const amount = line.debit - line.credit;
    if (amount === 0) continue;
    const contact = line.contactId ? contactById.get(line.contactId) : undefined;
    if (!contact) {
      unassigned.total += amount;
      unassigned.count += 1;
      continue;
    }
    const payee = payees.get(contact.id) ?? { contact, total: 0, payments: [] };
    payee.total += amount;
    payee.payments.push({ date: line.date, memo: line.memo, accountName: account.name, amount });
    payees.set(contact.id, payee);
  }

  const rows = [...payees.values()]
    .map((p) => ({ ...p, payments: p.payments.sort((a, b) => a.date.getTime() - b.date.getTime()) }))
    .sort((a, b) => b.total - a.total || a.contact.name.localeCompare(b.contact.name));
  return {
    rows,
    /** Interest lines with no contact — they can't be reported to anyone until tagged. */
    unassigned,
    interestAccounts,
    total: rows.reduce((s, r) => s + r.total, 0) + unassigned.total,
  };
}

/** Recipient's tax ID with all but the last four digits replaced by X, as allowed on payee copies. */
export function truncateTaxId(taxId: string): string {
  let seen = 0;
  const total = taxId.replace(/\D/g, "").length;
  return taxId.replace(/\d/g, (digit) => (++seen > total - 4 ? digit : "X"));
}
