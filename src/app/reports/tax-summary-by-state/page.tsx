import Link from "next/link";
import type { Account } from "@prisma/client";
import { requireBusiness } from "../../../lib/business";
import { taxSummaryByState } from "../../../lib/accounting";
import { formatMoney, todayUTC } from "../../../lib/money";
import { NO_STATE_KEY, type StateColumn, type StateTaxGroup, type TaxAllocation } from "../../../lib/taxByState";
import { ReportSectionHeader } from "../../../components/ReportSection";
import { ledgerHref, type DrillRange } from "../../../components/ReportTree";
import { PermittedLink } from "../../../components/Gate";
import { shownBusinessTaxId } from "../../../lib/access";

const DRILL_LINK = "hover:text-emerald-700 hover:underline dark:hover:text-emerald-400";

function GroupRows({
  groups,
  columns,
  drill,
}: {
  groups: StateTaxGroup<Account>[];
  columns: StateColumn[];
  drill: DrillRange;
}) {
  return (
    <>
      {groups.map((group) => (
        <tbody key={group.taxLine}>
          <tr>
            <td className="td font-medium">{group.taxLine}</td>
            {columns.map((col) => (
              <td key={col.key} className="td text-right money font-medium whitespace-nowrap">
                {group.values[col.key] === 0 ? "" : formatMoney(group.values[col.key])}
              </td>
            ))}
            <td className="td text-right money font-medium whitespace-nowrap">{formatMoney(group.total)}</td>
          </tr>
          {group.accounts.map(({ account, values, total }) => (
            <tr key={account.id}>
              <td className="td pl-8 text-zinc-500 dark:text-zinc-400">
                {account.code && <span className="mr-2 font-mono text-xs">{account.code}</span>}
                <Link href={ledgerHref(account.id, drill)} className={DRILL_LINK}>
                  {account.name}
                </Link>
              </td>
              {columns.map((col) => (
                <td key={col.key} className="td text-right money text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  {values[col.key] === 0 ? (
                    ""
                  ) : col.drillClassId ? (
                    <Link
                      href={ledgerHref(account.id, { ...drill, classId: col.drillClassId })}
                      className={DRILL_LINK}
                      title="View transactions"
                    >
                      {formatMoney(values[col.key])}
                    </Link>
                  ) : (
                    formatMoney(values[col.key])
                  )}
                </td>
              ))}
              <td className="td text-right money text-zinc-500 dark:text-zinc-400 whitespace-nowrap">{formatMoney(total)}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </>
  );
}

function TotalRow({
  label,
  totals,
  columns,
  grand,
  net,
}: {
  label: string;
  totals: Record<string, number>;
  columns: StateColumn[];
  grand: number;
  net?: boolean;
}) {
  const tone = (value: number) =>
    net ? (value < 0 ? "text-red-700 dark:text-red-400" : "text-emerald-800 dark:text-emerald-400") : "";
  return (
    <tr className={net ? "grand-total-row" : "total-row"}>
      <td className="td font-bold whitespace-nowrap">{label}</td>
      {columns.map((col) => (
        <td key={col.key} className={`td text-right money font-bold whitespace-nowrap ${tone(totals[col.key])}`}>
          {formatMoney(totals[col.key])}
        </td>
      ))}
      <td className={`td text-right money font-bold whitespace-nowrap ${tone(grand)}`}>{formatMoney(grand)}</td>
    </tr>
  );
}

export default async function TaxSummaryByStatePage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; allocate?: string }>;
}) {
  const business = await requireBusiness();
  const taxId = await shownBusinessTaxId(business);
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const allocate: TaxAllocation = sp.allocate === "income" ? "income" : "none";
  const report = await taxSummaryByState(business.id, year, allocate);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const { columns } = report;
  // Tax line column + one per state + Total column.
  const totalCols = columns.length + 2;
  const drill: DrillRange = { from: `${year}-01-01`, to: `${year}-12-31` };
  const noStateColumn = columns.find((c) => c.key === NO_STATE_KEY);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Tax Summary by State — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name}
            {taxId && ` · EIN ${taxId}`} · each class counted in the state set under{" "}
            <PermittedLink businessId={business.id} href="/settings/classes" className="text-emerald-700 dark:text-emerald-600 hover:underline">
              Settings → Classes
            </PermittedLink>
          </p>
        </div>
        <a
          className="btn btn-sm"
          href={`/api/export?report=tax-summary-by-state&year=${year}&allocate=${allocate}`}
        >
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
        <div>
          <label className="label">Activity with no state</label>
          <select name="allocate" defaultValue={allocate} className="input">
            <option value="none">Show in its own column</option>
            <option value="income">Spread across states by share of income</option>
          </select>
        </div>
        <button className="btn">Run report</button>
      </form>

      {columns.length === 0 ? (
        <div className="card text-sm text-zinc-500 dark:text-zinc-400">No income or expense activity in {year}.</div>
      ) : (
        <>
          {!report.hasStates && (
            <div className="card text-sm">
              None of the classes with activity in {year} has a state yet, so everything is in one
              column. Set a state on each class in{" "}
              <PermittedLink businessId={business.id} href="/settings/classes" className="text-emerald-700 dark:text-emerald-600 hover:underline">
                Settings → Classes
              </PermittedLink>{" "}
              to split this report.
            </div>
          )}
          {report.allocated && (
            <div className="card text-sm">
              Activity with no state (net {formatMoney(report.unassignedNet)}) is spread across the
              states by share of {year} income:{" "}
              {columns.map((c) => `${c.label} ${(report.shares[c.key] * 100).toFixed(1)}%`).join(" · ")}.
              Spread amounts are estimates, so state columns no longer drill down to transactions.
            </div>
          )}
          {allocate === "income" && !report.allocated && noStateColumn && (
            <div className="card text-sm">
              Nothing was spread: no state has income in {year} to base the split on.
            </div>
          )}

          <div className="card overflow-x-auto p-0">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Tax line</th>
                  {columns.map((col) => (
                    <th key={col.key} className="th text-right whitespace-nowrap">
                      {col.label}
                      <div className="text-xs font-normal text-zinc-500 dark:text-zinc-400">{col.sources.join(", ")}</div>
                    </th>
                  ))}
                  <th className="th text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                <ReportSectionHeader label="Income" tone="income" colSpan={totalCols} />
              </tbody>
              <GroupRows groups={report.incomeGroups} columns={columns} drill={drill} />
              <tbody>
                <TotalRow label="Total income" totals={report.incomeTotals} columns={columns} grand={report.totalIncome} />
                <ReportSectionHeader label="Deductions / Expenses" tone="expense" gap colSpan={totalCols} />
              </tbody>
              <GroupRows groups={report.expenseGroups} columns={columns} drill={drill} />
              <tbody>
                <TotalRow label="Total expenses" totals={report.expenseTotals} columns={columns} grand={report.totalExpenses} />
                <tr aria-hidden>
                  <td colSpan={totalCols} className="h-3" />
                </tr>
                <TotalRow label={`Net profit for ${year}`} totals={report.netTotals} columns={columns} grand={report.netProfit} net />
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        A line&apos;s state is the state of its class; lines with no class, or a class with no
        state, count as &ldquo;No state&rdquo;. How income and shared costs are actually apportioned
        differs by state — this is a bookkeeping worksheet for your tax preparer, not tax advice.
      </p>
    </div>
  );
}
