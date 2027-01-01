import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { todayUTC } from "../../../lib/money";
import { taxPacketReports } from "../../../lib/taxPacket";
import { EditOnly } from "../../../components/Gate";

export default async function TaxPacketPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year ? Number(sp.year) : currentYear - 1;
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const reports = taxPacketReports(year);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Reports
          </Link>
          <h1 className="page-title mt-1">Year-End Tax Packet — {year}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {business.name} · {reports.length} reports for {year} as CSV files in one ZIP
          </p>
        </div>
        <EditOnly businessId={business.id}>
          <a className="btn btn-primary" href={`/api/tax-packet?year=${year}`}>
            Download all (.zip)
          </a>
        </EditOnly>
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
        <button className="btn">Show</button>
      </form>

      <div className="card p-0">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Report</th>
              <th className="th">File in the packet</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody>
            {reports.map((report) => (
              <tr key={report.file}>
                <td className="td">
                  <Link href={report.page} className="hover:text-emerald-700 hover:underline dark:hover:text-emerald-400">
                    {report.title}
                  </Link>
                </td>
                <td className="td font-mono text-xs text-zinc-500 dark:text-zinc-400">{report.file}.csv</td>
                <td className="td text-right">
                  <a className="btn btn-sm" href={`/api/export?${report.query}`}>
                    CSV
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Run the{" "}
        <Link href={`/reports/tax-readiness?year=${year}`} className="text-emerald-700 dark:text-emerald-600 hover:underline">
          Tax Readiness Check
        </Link>{" "}
        first — the packet exports the books as they are.
      </p>
    </div>
  );
}
