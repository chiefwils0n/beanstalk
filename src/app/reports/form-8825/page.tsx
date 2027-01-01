import { Fragment } from "react";
import Link from "next/link";
import type { Account } from "@prisma/client";
import { requireBusiness } from "../../../lib/business";
import { form8825 } from "../../../lib/accounting";
import { formatMoney, todayUTC } from "../../../lib/money";
import {
  FORM_8825_REVISION,
  NO_CLASS_KEY,
  type Form8825AccountRow,
  type Form8825Column,
} from "../../../lib/form8825";
import { ReportSectionHeader } from "../../../components/ReportSection";
import { ledgerHref, type DrillRange } from "../../../components/ReportTree";

const DRILL_LINK = "hover:text-emerald-700 hover:underline dark:hover:text-emerald-400";

/** Line-number cell: the form's line, or blank for rows that aren't a form line. */
function LineNo({ line }: { line?: string }) {
  return <td className="td w-12 font-mono text-xs text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{line ?? ""}</td>;
}

function Amounts({
  values,
  total,
  columns,
  className = "",
  blankZero = true,
}: {
  values: Record<string, number>;
  total: number;
  columns: Form8825Column[];
  className?: string;
  blankZero?: boolean;
}) {
  const show = (value: number) => (blankZero && value === 0 ? "" : formatMoney(value));
  return (
    <>
      {columns.map((col) => (
        <td key={col.key} className={`td text-right money whitespace-nowrap ${className}`}>
          {show(values[col.key])}
        </td>
      ))}
      <td className={`td text-right money whitespace-nowrap ${className}`}>{show(total)}</td>
    </>
  );
}

/** Account detail under a line — each amount drills to that account + class for the year. */
function AccountRows({
  rows,
  columns,
  drill,
}: {
  rows: Form8825AccountRow<Account>[];
  columns: Form8825Column[];
  drill: DrillRange;
}) {
  return (
    <>
      {rows.map(({ account, values, total }) => (
        <tr key={account.id}>
          <LineNo />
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
              ) : (
                <Link
                  href={ledgerHref(account.id, { ...drill, classId: col.key === NO_CLASS_KEY ? "none" : col.key })}
                  className={DRILL_LINK}
                  title="View transactions"
                >
                  {formatMoney(values[col.key])}
                </Link>
              )}
            </td>
          ))}
          <td className="td text-right money text-zinc-500 dark:text-zinc-400 whitespace-nowrap">{formatMoney(total)}</td>
        </tr>
      ))}
    </>
  );
}

function TotalRow({
  line,
  label,
  totals,
  grand,
  columns,
  net,
}: {
  line?: string;
  label: string;
  totals: Record<string, number>;
  grand: number;
  columns: Form8825Column[];
  net?: boolean;
}) {
  const tone = (value: number) =>
    net ? (value < 0 ? "text-red-700 dark:text-red-400" : "text-emerald-800 dark:text-emerald-400") : "";
  return (
    <tr className={net ? "grand-total-row" : "total-row"}>
      <LineNo line={line} />
      <td className="td font-bold">{label}</td>
      {columns.map((col) => (
        <td key={col.key} className={`td text-right money font-bold whitespace-nowrap ${tone(totals[col.key])}`}>
          {formatMoney(totals[col.key])}
        </td>
      ))}
      <td className={`td text-right money font-bold whitespace-nowrap ${tone(grand)}`}>{formatMoney(grand)}</td>
    </tr>
  );
}

export default async function Form8825Page({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const report = await form8825(business.id, year);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const { columns, other } = report;
  // Line column + description column + one per class + Total column.
  const totalCols = columns.length + 3;
  const drill: DrillRange = { from: `${year}-01-01`, to: `${year}-12-31` };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Form 8825 View — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name}
            {business.taxId && ` · EIN ${business.taxId}`} · rental real estate income and expenses,
            one column per class
          </p>
        </div>
        <a className="btn btn-sm" href={`/api/export?report=form-8825&year=${year}`}>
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

      {columns.length === 0 ? (
        <div className="card text-sm text-zinc-500 dark:text-zinc-400">No income or expense activity in {year}.</div>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Line</th>
                <th className="th">Description</th>
                {columns.map((col) => (
                  <th key={col.key} className="th text-right whitespace-nowrap">
                    {col.name}
                  </th>
                ))}
                <th className="th text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              <ReportSectionHeader label="Rental real estate income" tone="income" colSpan={totalCols} />
              {report.incomeLines.map((l) => (
                <Fragment key={l.line}>
                  <tr className={l.total === 0 && l.accounts.length === 0 ? "text-zinc-500 dark:text-zinc-400" : ""}>
                    <LineNo line={l.line} />
                    <td className="td font-medium">{l.label}</td>
                    <Amounts values={l.values} total={l.total} columns={columns} className="font-medium" />
                  </tr>
                  <AccountRows rows={l.accounts} columns={columns} drill={drill} />
                </Fragment>
              ))}
              <TotalRow
                line="2c"
                label="Total rental real estate income"
                totals={report.incomeTotals}
                grand={report.totalIncome}
                columns={columns}
              />

              <ReportSectionHeader label="Rental real estate expenses" tone="expense" gap colSpan={totalCols} />
              {report.expenseLines.map((l) => (
                <Fragment key={l.line}>
                  <tr className={l.total === 0 && l.accounts.length === 0 ? "text-zinc-500 dark:text-zinc-400" : ""}>
                    <LineNo line={l.line} />
                    <td className="td font-medium">{l.label}</td>
                    <Amounts values={l.values} total={l.total} columns={columns} className="font-medium" />
                  </tr>
                  <AccountRows rows={l.accounts} columns={columns} drill={drill} />
                </Fragment>
              ))}
              <TotalRow
                line="18"
                label="Total rental real estate expenses"
                totals={report.expenseTotals}
                grand={report.totalExpenses}
                columns={columns}
              />
              <tr aria-hidden>
                <td colSpan={totalCols} className="h-3" />
              </tr>
              <TotalRow
                line="19"
                label="Income or (loss) from each property"
                totals={report.netTotals}
                grand={report.net}
                columns={columns}
                net
              />

              {other.hasActivity && (
                <>
                  <ReportSectionHeader label="Not on Form 8825" tone="equity" gap colSpan={totalCols} />
                  {[...other.incomeGroups.map((g) => ({ g, kind: "Income" })), ...other.expenseGroups.map((g) => ({ g, kind: "Expense" }))].map(
                    ({ g, kind }) => (
                      <Fragment key={`${kind}:${g.taxLine}`}>
                        <tr>
                          <LineNo />
                          <td className="td font-medium">
                            {g.taxLine}
                            <span className="ml-2 text-xs font-normal text-zinc-500 dark:text-zinc-400">{kind}</span>
                          </td>
                          <Amounts values={g.values} total={g.total} columns={columns} className="font-medium" />
                        </tr>
                        <AccountRows rows={g.accounts} columns={columns} drill={drill} />
                      </Fragment>
                    )
                  )}
                  <TotalRow
                    label="Net of activity not on Form 8825"
                    totals={other.netTotals}
                    grand={other.net}
                    columns={columns}
                  />
                  <tr aria-hidden>
                    <td colSpan={totalCols} className="h-3" />
                  </tr>
                  <TotalRow
                    label={`Net income for ${year} (all activity)`}
                    totals={report.overallNetTotals}
                    grand={report.overallNet}
                    columns={columns}
                    net
                  />
                </>
              )}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Line numbers follow Form 8825 ({FORM_8825_REVISION}); the Total column of lines 2c and 18
        is what goes on lines 20a and 20b. An account lands on a line through its &ldquo;tax
        line&rdquo; field: a Schedule E label is translated to the matching 8825 line, or label it
        directly, e.g. &ldquo;Wages (8825 Line 13)&rdquo;. Property details (line 1), Form 4797
        gains, and how to treat the items listed as not on the form are for you and your tax
        preparer — this is a bookkeeping worksheet, not tax advice.
      </p>
    </div>
  );
}
