import { Fragment } from "react";
import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { fixedAssetSchedule } from "../../../lib/accounting";
import { formatDate, formatMoney, todayUTC } from "../../../lib/money";
import { ASSET_CATEGORY_LABELS, type AssetCategory } from "../../../lib/fixedAssets";
import { PermittedLink } from "../../../components/Gate";

export default async function FixedAssetsReportPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const report = await fixedAssetSchedule(business.id, year);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const { totals } = report;
  const diffTone = (value: number) =>
    value === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400";

  return (
    <div data-report-width="wide" className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Fixed Assets &amp; Depreciation — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name} · straight-line schedule by class · assets managed under{" "}
            <PermittedLink businessId={business.id} href="/settings/fixed-assets" className="text-emerald-700 dark:text-emerald-600 hover:underline">
              Settings → Fixed assets
            </PermittedLink>
          </p>
        </div>
        <a className="btn btn-sm" href={`/api/export?report=fixed-assets&year=${year}`}>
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

      {report.assetCount === 0 && (
        <div className="card text-sm">
          No assets in service by the end of {year}. Add them in{" "}
          <PermittedLink businessId={business.id} href="/settings/fixed-assets" className="text-emerald-700 dark:text-emerald-600 hover:underline">
            Settings → Fixed assets
          </PermittedLink>{" "}
          to get a schedule; until then only the ledger&apos;s depreciation is shown.
        </div>
      )}

      {report.groups.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Asset</th>
                <th className="th">In service</th>
                <th className="th text-right">Life</th>
                <th className="th text-right">Cost</th>
                <th className="th text-right whitespace-nowrap">Prior depreciation</th>
                <th className="th text-right whitespace-nowrap">{year} depreciation</th>
                <th className="th text-right whitespace-nowrap">Net book value</th>
              </tr>
            </thead>
            <tbody>
              {report.groups.map((group) => (
                <Fragment key={group.key}>
                  <tr>
                    <td className="td font-semibold" colSpan={7}>
                      {group.name}
                    </td>
                  </tr>
                  {group.rows.map(({ asset, prior, current, netBookValue }) => (
                    <tr key={asset.id}>
                      <td className="td pl-8">
                        {asset.name}
                        <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">
                          {ASSET_CATEGORY_LABELS[asset.category as AssetCategory] ?? asset.category}
                          {asset.disposedAt && ` · disposed ${formatDate(asset.disposedAt)}`}
                        </span>
                      </td>
                      <td className="td whitespace-nowrap text-zinc-500 dark:text-zinc-400">{formatDate(asset.placedInService)}</td>
                      <td className="td text-right whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                        {asset.lifeYears > 0 ? `${asset.lifeYears} yr` : "—"}
                      </td>
                      <td className="td text-right money">{formatMoney(asset.cost)}</td>
                      <td className="td text-right money">{formatMoney(prior)}</td>
                      <td className="td text-right money font-medium">{formatMoney(current)}</td>
                      <td className="td text-right money">{formatMoney(netBookValue)}</td>
                    </tr>
                  ))}
                  <tr className="total-row">
                    <td className="td font-medium" colSpan={3}>
                      Total {group.name}
                    </td>
                    <td className="td text-right money font-medium">{formatMoney(group.cost)}</td>
                    <td className="td text-right money font-medium">{formatMoney(group.prior)}</td>
                    <td className="td text-right money font-bold">{formatMoney(group.current)}</td>
                    <td className="td text-right money font-medium">{formatMoney(group.netBookValue)}</td>
                  </tr>
                  <tr>
                    <td className="td pl-8 text-sm text-zinc-500 dark:text-zinc-400" colSpan={5}>
                      Depreciation expense in the ledger
                      <span className={`ml-3 ${diffTone(group.difference)}`}>
                        {group.difference === 0 ? "matches the schedule" : `ledger minus schedule ${formatMoney(group.difference)}`}
                      </span>
                    </td>
                    <td className="td text-right money text-zinc-500 dark:text-zinc-400">{formatMoney(group.ledger)}</td>
                    <td className="td" />
                  </tr>
                </Fragment>
              ))}
              <tr className="grand-total-row">
                <td className="td font-bold" colSpan={3}>
                  Total schedule
                </td>
                <td className="td text-right money font-bold">{formatMoney(totals.cost)}</td>
                <td className="td text-right money font-bold">{formatMoney(totals.prior)}</td>
                <td className="td text-right money font-bold">{formatMoney(totals.current)}</td>
                <td className="td text-right money font-bold">{formatMoney(totals.netBookValue)}</td>
              </tr>
              <tr>
                <td className="td text-sm" colSpan={5}>
                  Total depreciation expense in the ledger
                  <span className={`ml-3 ${diffTone(totals.difference)}`}>
                    {totals.difference === 0 ? "matches the schedule" : `ledger minus schedule ${formatMoney(totals.difference)}`}
                  </span>
                </td>
                <td className="td text-right money font-medium">{formatMoney(totals.ledger)}</td>
                <td className="td" />
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Depreciation here is straight-line (cost ÷ life, pro-rated by the convention) and posts
        nothing to the ledger. It does not compute accelerated MACRS methods, bonus depreciation
        or Section 179, so equipment and improvements can differ from your tax software&apos;s
        figures. Ledger depreciation comes from expense accounts with &ldquo;depreciation&rdquo; in
        their name or tax line
        {report.depreciationAccounts.length > 0 &&
          ` (${report.depreciationAccounts.map((a) => `${a.code ? a.code + " " : ""}${a.name}`).join(", ")})`}
        . A bookkeeping worksheet for your tax preparer, not tax advice.
      </p>
    </div>
  );
}
