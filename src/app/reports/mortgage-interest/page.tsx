import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { mortgageInterest } from "../../../lib/accounting";
import { formatMoney, todayUTC } from "../../../lib/money";
import { ledgerHref, type DrillRange } from "../../../components/ReportTree";

const DRILL_LINK = "hover:text-emerald-700 hover:underline dark:hover:text-emerald-400";

export default async function MortgageInterestPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const report = await mortgageInterest(business.id, year);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const drill: DrillRange = { from: `${year}-01-01`, to: `${year}-12-31` };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Mortgage Interest by Property — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name} · interest paid on each loan, to tie to the lender&apos;s year-end statement
          </p>
        </div>
        <a className="btn btn-sm" href={`/api/export?report=mortgage-interest&year=${year}`}>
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

      {report.loans.length === 0 ? (
        <div className="card text-sm text-zinc-500 dark:text-zinc-400">
          No loans yet. Add one under{" "}
          <Link href="/loans" className="text-emerald-700 dark:text-emerald-600 hover:underline">
            Loans
          </Link>
          .
        </div>
      ) : (
        <>
          <div className="card overflow-x-auto p-0">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Loan</th>
                  <th className="th">Class</th>
                  <th className="th">Lender</th>
                  <th className="th text-right">Payments</th>
                  <th className="th text-right">Interest paid</th>
                  <th className="th text-right">Principal paid</th>
                  <th className="th text-right whitespace-nowrap">Balance at Dec 31</th>
                </tr>
              </thead>
              <tbody>
                {report.loans.map((loan) => (
                  <tr key={loan.id}>
                    <td className="td">
                      <Link href={`/loans/${loan.id}`} className={DRILL_LINK}>
                        {loan.name}
                      </Link>
                      {loan.status !== "ACTIVE" && <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">closed</span>}
                    </td>
                    <td className="td text-zinc-500 dark:text-zinc-400">{loan.classes.join(", ") || "—"}</td>
                    <td className="td text-zinc-500 dark:text-zinc-400">{loan.lender ?? "—"}</td>
                    <td className="td text-right">{loan.payments}</td>
                    <td className="td text-right money font-medium">{formatMoney(loan.interest)}</td>
                    <td className="td text-right money">{formatMoney(loan.principal)}</td>
                    <td className="td text-right money">
                      <Link
                        href={ledgerHref(loan.liabilityAccountId, { to: drill.to })}
                        className={DRILL_LINK}
                        title={loan.liabilityAccountName}
                      >
                        {formatMoney(loan.endingBalance)}
                      </Link>
                    </td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td className="td font-bold" colSpan={4}>
                    Total from loan payments
                  </td>
                  <td className="td text-right money font-bold">{formatMoney(report.trackerTotal)}</td>
                  <td className="td text-right money font-bold">{formatMoney(report.principalTotal)}</td>
                  <td className="td" />
                </tr>
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto p-0">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">
                    Ledger: {report.interestAccounts.map((a) => `${a.code ? a.code + " " : ""}${a.name}`).join(", ")}
                  </th>
                  <th className="th text-right">Interest expense</th>
                </tr>
              </thead>
              <tbody>
                {report.ledgerRows.map((row) => (
                  <tr key={row.classId}>
                    <td className="td">{row.name}</td>
                    <td className="td text-right money">
                      {report.interestAccounts.length === 1 ? (
                        <Link
                          href={ledgerHref(report.interestAccounts[0].id, { ...drill, classId: row.classId })}
                          className={DRILL_LINK}
                          title="View transactions"
                        >
                          {formatMoney(row.amount)}
                        </Link>
                      ) : (
                        formatMoney(row.amount)
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td className="td font-bold">Total in the ledger</td>
                  <td className="td text-right money font-bold">{formatMoney(report.ledgerTotal)}</td>
                </tr>
                <tr>
                  <td className="td">Ledger minus loan payments</td>
                  <td
                    className={`td text-right money font-medium ${
                      report.difference === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {formatMoney(report.difference)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        The first table adds up the interest portion of each recorded loan payment; a loan&apos;s
        class is the class its interest was posted to. The second is everything posted to the
        loans&apos; interest accounts. A difference means interest was posted outside a loan payment
        (or a payment isn&apos;t linked to its loan). Compare both with the lender&apos;s year-end
        interest statement.
      </p>
    </div>
  );
}
