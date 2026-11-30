import { splitByWeights } from "./taxByState";

type PartnerLike = { id: string; name: string; contactId: string | null; ownershipPct: number };
type AccountLike = { id: string; code: string | null; name: string; type: string };
type LineLike = { accountId: string; contactId: string | null; debit: number; credit: number; date: Date };

export type PartnerCapitalRow = {
  partner: PartnerLike;
  /** Share of the ownership percentages on file (0–1). */
  share: number;
  beginning: number;
  contributions: number;
  income: number;
  /** Negative: money taken out. */
  distributions: number;
  ending: number;
};

export type EquityAccountDetail<A> = {
  account: A;
  contributions: number;
  distributions: number;
  /** Portion of this account's activity tagged to a partner's contact. */
  tagged: number;
};

/**
 * Book-basis capital rollforward per partner for a tax year.
 *
 * Equity-account lines tagged with a partner's linked contact belong to that
 * partner; every other equity line and all net income is shared by ownership
 * percentage (the percentages on file are applied to all prior years too).
 * Credits to equity accounts are contributions, debits are distributions.
 * Pure — the caller supplies every posted line up to the end of the year.
 */
export function buildPartnerCapital<A extends AccountLike>(input: {
  year: number;
  partners: PartnerLike[];
  accounts: A[];
  lines: LineLike[];
}) {
  const { year, partners, accounts, lines } = input;
  const yearStart = Date.UTC(year, 0, 1);
  const acctById = new Map(accounts.map((a) => [a.id, a]));
  const partnerByContact = new Map(
    partners.filter((p) => p.contactId).map((p) => [p.contactId as string, p.id])
  );
  const weights = partners.map((p) => Math.max(p.ownershipPct, 0));
  const pctTotal = weights.reduce((s, w) => s + w, 0);

  type Bucket = { beginning: number; contributions: number; income: number; distributions: number };
  const blank = (): Bucket => ({ beginning: 0, contributions: 0, income: 0, distributions: 0 });
  const direct = new Map(partners.map((p) => [p.id, blank()]));
  const shared = blank();
  const detail = new Map<string, EquityAccountDetail<A>>();

  for (const line of lines) {
    const acct = acctById.get(line.accountId);
    if (!acct) continue;
    const before = line.date.getTime() < yearStart;
    if (acct.type === "INCOME" || acct.type === "EXPENSE") {
      const net = line.credit - line.debit;
      if (before) shared.beginning += net;
      else shared.income += net;
      continue;
    }
    if (acct.type !== "EQUITY") continue;
    const partnerId = line.contactId ? partnerByContact.get(line.contactId) : undefined;
    const bucket = partnerId ? direct.get(partnerId)! : shared;
    if (before) {
      bucket.beginning += line.credit - line.debit;
      continue;
    }
    bucket.contributions += line.credit;
    bucket.distributions -= line.debit;
    const d = detail.get(acct.id) ?? { account: acct, contributions: 0, distributions: 0, tagged: 0 };
    d.contributions += line.credit;
    d.distributions -= line.debit;
    if (partnerId) d.tagged += line.credit - line.debit;
    detail.set(acct.id, d);
  }

  const split = (amount: number) => splitByWeights(amount, weights);
  const parts = {
    beginning: split(shared.beginning),
    contributions: split(shared.contributions),
    income: split(shared.income),
    distributions: split(shared.distributions),
  };
  const rows: PartnerCapitalRow[] = partners.map((partner, i) => {
    const own = direct.get(partner.id)!;
    const beginning = own.beginning + parts.beginning[i];
    const contributions = own.contributions + parts.contributions[i];
    const income = parts.income[i];
    const distributions = own.distributions + parts.distributions[i];
    return {
      partner,
      share: pctTotal > 0 ? weights[i] / pctTotal : 0,
      beginning,
      contributions,
      income,
      distributions,
      ending: beginning + contributions + income + distributions,
    };
  });

  const sumDirect = (key: keyof Bucket) => [...direct.values()].reduce((s, b) => s + b[key], 0);
  const totals = {
    beginning: shared.beginning + sumDirect("beginning"),
    contributions: shared.contributions + sumDirect("contributions"),
    income: shared.income,
    distributions: shared.distributions + sumDirect("distributions"),
    ending: 0,
  };
  totals.ending = totals.beginning + totals.contributions + totals.income + totals.distributions;

  return {
    rows,
    totals,
    /** In-year activity per equity account, for tracing the contributions and distributions. */
    equityDetail: [...detail.values()].sort((a, b) =>
      (a.account.code ?? a.account.name).localeCompare(b.account.code ?? b.account.name)
    ),
    /** Sum of the ownership percentages on file — should be 100. */
    pctTotal,
    /** False when nothing could be allocated (no partners, or all at 0%). */
    allocated: pctTotal > 0,
  };
}
