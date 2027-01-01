import Link from "next/link";
import { notFound } from "next/navigation";
import { requireBusiness } from "../../../../lib/business";
import { prisma } from "../../../../lib/db";
import { interestPaidByPayee } from "../../../../lib/reports";
import { formatDate, formatMoney, todayUTC } from "../../../../lib/money";
import { maskTaxId } from "../../../../lib/taxId";
import { FORM_1099_INT_REVISION } from "../../../../lib/form1099IntPdf";
import { prepareForm1099Int } from "../../../../lib/form1099IntPrep";
import { EditOnly } from "../../../../components/Gate";
import { canEdit } from "../../../../lib/access";

function Block({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <div className="label">{title}</div>
      {lines.filter(Boolean).map((line) => (
        <div key={line}>{line}</div>
      ))}
    </div>
  );
}

export default async function Form1099IntPayeePage({
  params,
  searchParams,
}: {
  params: Promise<{ contactId: string }>;
  searchParams: Promise<{ year?: string }>;
}) {
  const business = await requireBusiness();
  const { contactId } = await params;
  const sp = await searchParams;
  const year = sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : todayUTC().getUTCFullYear();
  const contact = await prisma.contact.findFirst({ where: { id: contactId, businessId: business.id } });
  if (!contact) notFound();

  const report = await interestPaidByPayee(business.id, year);
  const payee = report.rows.find((r) => r.contact.id === contact.id);
  const interest = payee?.total ?? 0;
  const { data, problems, blocking } = prepareForm1099Int({ business, contact, year, interest, truncate: false });
  const download = `/api/form-1099-int?contact=${contact.id}&year=${year}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={`/reports/form-1099-int?year=${year}`} className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
          ← Form 1099-INT
        </Link>
        <h1 className="page-title mt-1">
          Form 1099-INT — {contact.name} — {year}
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {business.name} · fills Form 1099-INT ({FORM_1099_INT_REVISION})
        </p>
      </div>

      {problems.length > 0 && (
        <div className="card text-sm">
          <div className="font-semibold text-amber-700 dark:text-amber-300">Before you file</div>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="card grid gap-4 text-sm sm:grid-cols-3">
        <Block
          title="Payer"
          lines={[data.payer.name, data.payer.address, data.payer.cityStateZip, data.payer.phone, data.payer.tin && `TIN ${(await canEdit(business.id)) ? data.payer.tin : maskTaxId(data.payer.tin)}`]}
        />
        <Block
          title="Recipient"
          lines={[
            data.recipient.name,
            data.recipient.address,
            data.recipient.cityStateZip,
            data.recipient.tin && `TIN ${maskTaxId(data.recipient.tin)}`,
          ]}
        />
        <div>
          <div className="label">Box 1 — Interest income</div>
          <div className="money text-lg font-bold">{formatMoney(interest)}</div>
          <div className="text-zinc-500 dark:text-zinc-400">
            {payee?.payments.length ?? 0} payment{payee?.payments.length === 1 ? "" : "s"} in {year}
          </div>
        </div>
      </div>

      {!blocking && (
        <div className="card flex flex-wrap items-center gap-3 text-sm">
          <EditOnly businessId={business.id}>
            <a className="btn btn-primary" href={download}>
              Download filled form (PDF)
            </a>
          </EditOnly>
          <EditOnly businessId={business.id}>
            <a className="btn" href={`${download}&truncate=1`}>
              Download with recipient&apos;s tax ID truncated
            </a>
          </EditOnly>
          <span className="text-zinc-500 dark:text-zinc-400">Copy B and instructions for the recipient, then Copy 2 and Copy 1.</span>
        </div>
      )}

      {payee && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Date</th>
                <th className="th">Memo</th>
                <th className="th">Account</th>
                <th className="th text-right">Interest</th>
              </tr>
            </thead>
            <tbody>
              {payee.payments.map((payment, i) => (
                <tr key={i}>
                  <td className="td whitespace-nowrap">{formatDate(payment.date)}</td>
                  <td className="td text-zinc-500 dark:text-zinc-400">{payment.memo}</td>
                  <td className="td text-zinc-500 dark:text-zinc-400">{payment.accountName}</td>
                  <td className="td text-right money">{formatMoney(payment.amount)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td className="td font-semibold" colSpan={3}>
                  Total — box 1
                </td>
                <td className="td text-right money font-semibold">{formatMoney(interest)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        The download leaves out Copy A: the Copy A in the IRS&apos;s downloadable form is not
        scannable and must not be mailed to the IRS. File the IRS&apos;s copy electronically or on an
        official printed form, using the figures above. The PDF contains tax IDs — handle it like a
        W-9. This is a bookkeeping aid, not tax advice.
      </p>
    </div>
  );
}
