import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { taxReadiness } from "../../../lib/accounting";
import { formatMoney, todayUTC } from "../../../lib/money";
import type { ReadinessCheck, ReadinessRow } from "../../../lib/taxReadiness";
import { ledgerHref, type DrillRange } from "../../../components/ReportTree";
import { PermittedLink } from "../../../components/Gate";

const BADGES: Record<ReadinessCheck["status"], { text: string; className: string }> = {
  ok: { text: "OK", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  review: { text: "Review", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  info: { text: "Note", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
};

function rowHref(row: ReadinessRow, drill: DrillRange): string | undefined {
  if (!row.link) return undefined;
  if (row.link.kind === "ledger") return ledgerHref(row.link.accountId, { ...drill, classId: row.link.classId });
  if (row.link.kind === "account") return `/accounts/${row.link.accountId}`;
  return row.link.href;
}

export default async function TaxReadinessPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const checks = await taxReadiness(business.id, year, business.lockDate);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const drill: DrillRange = { from: `${year}-01-01`, to: `${year}-12-31` };
  const toReview = checks.filter((c) => c.status === "review").length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
          ← Reports
        </Link>
        <h1 className="page-title mt-1">Tax Readiness Check — {year}</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {business.name} ·{" "}
          {toReview === 0 ? "nothing to review" : `${toReview} of ${checks.length} checks need review`}
        </p>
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
        <button className="btn">Run check</button>
      </form>

      {checks.map((check) => (
        <div key={check.id} className="card p-0">
          <div className="flex items-start justify-between gap-4 p-4">
            <div>
              <h2 className="font-semibold">{check.title}</h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{check.summary}</p>
            </div>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${BADGES[check.status].className}`}>
              {BADGES[check.status].text}
            </span>
          </div>
          {check.rows.length > 0 && (
            <table className="w-full">
              <tbody>
                {check.rows.map((row) => {
                  const href = rowHref(row, drill);
                  return (
                    <tr key={row.label}>
                      <td className="td">
                        {href ? (
                          <PermittedLink businessId={business.id} href={href} className="hover:text-emerald-700 hover:underline dark:hover:text-emerald-400">
                            {row.label}
                          </PermittedLink>
                        ) : (
                          row.label
                        )}
                      </td>
                      <td className="td text-sm text-zinc-500 dark:text-zinc-400">{row.detail ?? ""}</td>
                      <td className="td text-right money whitespace-nowrap">
                        {row.amount === undefined ? "" : formatMoney(row.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ))}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        These checks look for gaps in the bookkeeping data behind the tax reports. They don&apos;t
        check the tax treatment of any item — that is for you and your tax preparer.
      </p>
    </div>
  );
}
