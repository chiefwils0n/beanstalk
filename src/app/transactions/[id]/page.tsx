import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "../../../lib/db";
import { requireUser } from "../../../lib/auth";
import { flattenAccounts } from "../../../lib/accounting";
import { flattenContacts } from "../../../lib/contacts";
import { voidEntry, deleteEntry } from "../../../lib/actions";
import { formatDate, toDateInput, todayUTC } from "../../../lib/money";
import { entryDraft } from "../../../lib/entryDraft";
import { EntryForm } from "../../../components/EntryForm";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { AuditList } from "../../../components/AuditList";
import { withDiffs } from "../../../lib/audit";
import { ClosedPeriodNote } from "../../../components/ClosedPeriodNote";
import { requireView } from "../../../lib/access";
import { EditableFields, EditOnly } from "../../../components/Gate";

export default async function TransactionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    include: { lines: true, tags: true, documents: true },
  });
  if (!entry) notFound();
  await requireView(entry.businessId);
  const business = await prisma.business.findUnique({ where: { id: entry.businessId }, select: { lockDate: true } });
  const lockDate = business?.lockDate && entry.date <= business.lockDate ? business.lockDate : null;

  const [accounts, tags, classes, contacts, auditEvents] = await Promise.all([
    prisma.account.findMany({ where: { businessId: entry.businessId } }),
    prisma.tag.findMany({ where: { businessId: entry.businessId }, orderBy: { name: "asc" } }),
    prisma.class.findMany({ where: { businessId: entry.businessId }, orderBy: { name: "asc" } }),
    prisma.contact.findMany({
      where: { businessId: entry.businessId },
      include: { type: true },
      orderBy: { name: "asc" },
    }),
    prisma.auditEvent.findMany({ where: { entryId: id }, orderBy: { createdAt: "desc" } }),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/transactions" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
            ← Transactions
          </Link>
          <h1 className="page-title mt-1">
            {entry.memo}
            {entry.status === "VOID" && (
              <span className="badge ml-2 bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                void
              </span>
            )}
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Posted {formatDate(entry.date)}</p>
        </div>
        <div className="flex items-center gap-2">
          {lockDate && <ClosedPeriodNote lockDate={lockDate} />}
          <EditOnly businessId={entry.businessId}>
            <Link href={`/transactions/new?from=${entry.id}`} className="btn btn-sm">
              Duplicate
            </Link>
            {!lockDate && entry.status === "POSTED" && (
              <form action={voidEntry}>
                <input type="hidden" name="id" value={entry.id} />
                <ConfirmButton message="Void this entry? It will be excluded from all balances and reports." className="btn btn-sm">
                  Void
                </ConfirmButton>
              </form>
            )}
            {!lockDate && (
              <form action={deleteEntry}>
                <input type="hidden" name="id" value={entry.id} />
                <ConfirmButton message="Permanently delete this entry?">Delete</ConfirmButton>
              </form>
            )}
          </EditOnly>
        </div>
      </div>

      {entry.documents.length > 0 && (
        <div className="card">
          <h2 className="mb-2 font-semibold">Attached documents</h2>
          <ul className="text-sm">
            {entry.documents.map((doc) => {
              const href = doc.storage === "local" ? `/api/documents/${doc.id}` : doc.webViewLink;
              return (
                <li key={doc.id}>
                  <span className="mr-1.5">📎</span>
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer" className="text-emerald-700 dark:text-emerald-600 hover:underline">
                      {doc.name}
                    </a>
                  ) : (
                    doc.name
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <EditableFields businessId={entry.businessId}>
        <EntryForm
          accounts={flattenAccounts(accounts)}
          tags={tags.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
          classes={classes.map((c) => ({ id: c.id, name: c.name }))}
          contacts={flattenContacts(contacts)}
          defaultDate={toDateInput(todayUTC())}
          entryId={entry.id}
          initial={entryDraft(entry)}
        />
      </EditableFields>

      <div className="card">
        <h2 className="mb-2 font-semibold">History</h2>
        <AuditList events={withDiffs(auditEvents)} />
      </div>
    </div>
  );
}
