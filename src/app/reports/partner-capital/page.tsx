import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { partnerCapital } from "../../../lib/accounting";
import { formatMoney, todayUTC } from "../../../lib/money";
import { ledgerHref, type DrillRange } from "../../../components/ReportTree";
import { PermittedLink } from "../../../components/Gate";
import { shownBusinessTaxId } from "../../../lib/access";

const DRILL_LINK = "hover:text-emerald-700 hover:underline dark:hover:text-emerald-400";

export default async function PartnerCapitalPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const taxId = await shownBusinessTaxId(business);
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const report = await partnerCapital(business.id, year);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const drill: DrillRange = { from: `${year}-01-01`, to: `${year}-12-31` };
  const { rows, totals } = report;
  const tieOut = totals.ending - report.balanceSheetEquity;
  const lines: { label: string; key: "beginning" | "contributions" | "income" | "distributions" | "ending"; bold?: boolean }[] = [
    { label: `Capital at January 1, ${year}`, key: "beginning" },
    { label: "Contributions", key: "contributions" },
    { label: "Share of net income (loss)", key: "income" },
    { label: "Distributions and withdrawals", key: "distributions" },
    { label: `Capital at December 31, ${year}`, key: "ending", bold: true },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Partner Capital — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name}
            {taxId && ` · EIN ${taxId}`} · book basis · partners set under{" "}
            <PermittedLink businessId={business.id} href="/settings/partners" className="text-emerald-700 dark:text-emerald-600 hover:underline">
              Settings → Partners
            </PermittedLink>
          </p>
        </div>
        <a className="btn btn-sm" href={`/api/export?report=partner-capital&year=${year}`}>
          Export CSV
        </a>
      </div>

      <form className="card flex flex-wrap items-end gap-3" method="GET">
        <div>
          <label className="label">Tax year</label>
          <select name="year" defaultValue={String(year)} className="input">
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <button className="btn">Run report</button>
      </form>

      {!report.allocated && (
        <div className="card text-sm">
          No partners with an ownership percentage yet, so only the total is shown. Add them in{" "}
          <PermittedLink businessId={business.id} href="/settings/partners" className="text-emerald-700 dark:text-emerald-600 hover:underline">
            Settings → Partners
          </PermittedLink>
          .
        </div>
      )}
      {report.allocated && Math.abs(report.pctTotal - 100) > 0.001 && (
        <div className="card text-sm">
          Ownership percentages add up to {report.pctTotal}%, not 100%. Shared amounts are split in
          proportion to the percentages on file.
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th" />
              {rows.map((r) => (
                <th key={r.partner.id} className="th text-right whitespace-nowrap">
                  {r.partner.name}
                  <div className="text-xs font-normal text-zinc-500 dark:text-zinc-400">{(r.share * 100).toFixed(2).replace(/\.?0+$/, "")}%</div>
                </th>
              ))}
              <th className="th text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.key} className={line.bold ? "grand-total-row" : ""}>
                <td className={`td whitespace-nowrap ${line.bold ? "font-bold" : ""}`}>{line.label}</td>
                {rows.map((r) => (
                  <td key={r.partner.id} className={`td text-right money whitespace-nowrap ${line.bold ? "font-bold" : ""}`}>
                    {formatMoney(r[line.key])}
                  </td>
                ))}
                <td className={`td text-right money whitespace-nowrap ${line.bold ? "font-bold" : "font-medium"}`}>
                  {formatMoney(totals[line.key])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card flex items-center justify-between text-sm">
        <span>
          Total equity on the{" "}
          <Link href={`/reports/balance-sheet?asOf=${year}-12-31`} className="text-emerald-700 dark:text-emerald-600 hover:underline">
            balance sheet at December 31, {year}
          </Link>
        </span>
        <span className="money">
          {formatMoney(report.balanceSheetEquity)}
          <span className={`ml-3 ${tieOut === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}>
            {tieOut === 0 ? "ties out" : `off by ${formatMoney(tieOut)}`}
          </span>
        </span>
      </div>

      {report.equityDetail.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Equity account activity in {year}</th>
                <th className="th text-right">Contributions</th>
                <th className="th text-right">Distributions</th>
                <th className="th text-right whitespace-nowrap">Tagged to a partner</th>
              </tr>
            </thead>
            <tbody>
              {report.equityDetail.map((d) => (
                <tr key={d.account.id}>
                  <td className="td">
                    {d.account.code && <span className="mr-2 font-mono text-xs">{d.account.code}</span>}
                    <Link href={ledgerHref(d.account.id, drill)} className={DRILL_LINK}>
                      {d.account.name}
                    </Link>
                  </td>
                  <td className="td text-right money">{d.contributions === 0 ? "" : formatMoney(d.contributions)}</td>
                  <td className="td text-right money">{d.distributions === 0 ? "" : formatMoney(d.distributions)}</td>
                  <td className="td text-right money text-zinc-500 dark:text-zinc-400">{d.tagged === 0 ? "" : formatMoney(d.tagged)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Book basis, from the ledger: credits to equity accounts count as contributions and debits
        as distributions. Equity lines tagged with a partner&apos;s contact go to that partner;
        untagged lines and net income are split by the ownership percentages on file, which are
        applied to every prior year as well. Schedule K-1 capital accounts are reported on the tax
        basis and can differ — this is a bookkeeping worksheet for your tax preparer, not tax
        advice.
      </p>
    </div>
  );
}
