import Link from "next/link";
import { requireBusiness } from "../../../lib/business";
import { interestPaidByPayee } from "../../../lib/reports";
import { formatMoney, todayUTC } from "../../../lib/money";
import { maskTaxId } from "../../../lib/taxId";
import { openTaxId } from "../../../lib/taxIdCrypto";
import { PermittedLink } from "../../../components/Gate";

export default async function Form1099IntPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const sp = await searchParams;
  const currentYear = todayUTC().getUTCFullYear();
  const year = sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : currentYear;
  const report = await interestPaidByPayee(business.id, year);
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);
  const payerIncomplete = !business.taxId || !business.address || !business.city || !business.state || !business.zip;

  return (
    <div data-report-width="wide" className="flex flex-col gap-6">
      <div>
        <Link href="/reports" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
          ← Reports
        </Link>
        <h1 className="page-title mt-1">Form 1099-INT — {year}</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{business.name} · interest paid to each contact, from the ledger</p>
      </div>

      <form className="card flex flex-wrap items-end gap-3" method="GET">
        <div>
          <label className="label">Calendar year</label>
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

      {payerIncomplete && (
        <div className="card text-sm">
          Your business tax ID or mailing address is missing; both are printed in the payer box.
          Add them in{" "}
          <PermittedLink businessId={business.id} href={`/settings/businesses/${business.id}`} className="text-emerald-700 dark:text-emerald-600 hover:underline">
            Settings → Businesses
          </PermittedLink>
          .
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Paid to</th>
              <th className="th">Tax ID</th>
              <th className="th">Mailing address</th>
              <th className="th text-right">Payments</th>
              <th className="th text-right">Interest paid</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody>
            {report.rows.length === 0 && (
              <tr>
                <td className="td text-zinc-500 dark:text-zinc-400" colSpan={6}>
                  No interest was paid to a named contact in {year}.
                </td>
              </tr>
            )}
            {report.rows.map(({ contact, total, payments }) => {
              const tin = openTaxId(contact.taxId);
              const hasAddress = contact.address && contact.city && contact.state && contact.zip;
              return (
                <tr key={contact.id}>
                  <td className="td font-medium">
                    <Link href={`/contacts/${contact.id}`} className="hover:underline">
                      {contact.name}
                    </Link>
                  </td>
                  <td className="td text-sm whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                    {tin.locked ? "Locked" : tin.value ? maskTaxId(tin.value) : <span className="text-amber-700 dark:text-amber-300">Missing</span>}
                  </td>
                  <td className="td text-sm text-zinc-500 dark:text-zinc-400">
                    {hasAddress ? (
                      [contact.address, contact.city, contact.state, contact.zip].join(", ")
                    ) : (
                      <span className="text-amber-700 dark:text-amber-300">Address incomplete</span>
                    )}
                  </td>
                  <td className="td text-right">{payments.length}</td>
                  <td className="td text-right money font-medium">{formatMoney(total)}</td>
                  <td className="td text-right">
                    <Link className="btn btn-sm" href={`/reports/form-1099-int/${contact.id}?year=${year}`}>
                      Prepare form
                    </Link>
                  </td>
                </tr>
              );
            })}
            {report.unassigned.count > 0 && (
              <tr>
                <td className="td text-amber-700 dark:text-amber-300" colSpan={3}>
                  Interest with no contact on the line — tag these to count them
                </td>
                <td className="td text-right">{report.unassigned.count}</td>
                <td className="td text-right money">{formatMoney(report.unassigned.total)}</td>
                <td className="td" />
              </tr>
            )}
            <tr className="total-row">
              <td className="td font-semibold" colSpan={4}>
                Total interest expense
              </td>
              <td className="td text-right money font-semibold">{formatMoney(report.total)}</td>
              <td className="td" />
            </tr>
          </tbody>
        </table>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Counts everything posted in {year}{" "}
        to expense accounts with &ldquo;interest&rdquo; in their name or tax line
        {report.interestAccounts.length > 0 &&
          ` (${report.interestAccounts.map((a) => `${a.code ? a.code + " " : ""}${a.name}`).join(", ")})`}
        , by the contact on each line. Whether a payee needs a Form 1099-INT depends on the kind of
        interest, the amount and how the payee is organised — check the form instructions or ask
        your tax preparer. This is a bookkeeping worksheet, not tax advice.
      </p>
    </div>
  );
}
