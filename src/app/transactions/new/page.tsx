import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "../../../lib/db";
import { requireEditableBusiness } from "../../../lib/business";
import { flattenAccounts } from "../../../lib/accounting";
import { flattenContacts } from "../../../lib/contacts";
import { formatDate, toDateInput, todayUTC } from "../../../lib/money";
import { duplicateDraft } from "../../../lib/entryDraft";
import { EntryForm } from "../../../components/EntryForm";

export default async function NewTransactionPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const business = await requireEditableBusiness();
  // ?from=<entry id> starts the form as a copy of that entry; nothing is saved until it's posted.
  const { from } = await searchParams;
  const source = from
    ? await prisma.journalEntry.findFirst({
        where: { id: from, businessId: business.id },
        include: { lines: true, tags: true },
      })
    : null;
  if (from && !source) notFound();
  const sourceAccountIds = new Set(source?.lines.map((l) => l.accountId));
  const [accounts, tags, classes, contacts] = await Promise.all([
    prisma.account.findMany({ where: { businessId: business.id } }),
    prisma.tag.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
    prisma.class.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
    prisma.contact.findMany({
      where: { businessId: business.id },
      include: { type: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // Hide archived accounts, unless the entry being copied uses one.
  const archived = new Set(accounts.filter((a) => a.isArchived).map((a) => a.id));
  const options = flattenAccounts(accounts).filter((a) => !archived.has(a.id) || sourceAccountIds.has(a.id));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">{source ? "Duplicate transaction" : "New transaction"}</h1>
      {source && (
        <p className="text-sm">
          Copied from{" "}
          <Link
            href={`/transactions/${source.id}`}
            className="text-emerald-700 dark:text-emerald-600 hover:underline"
          >
            {source.memo}
          </Link>{" "}
          ({formatDate(source.date)}). Nothing is saved until you post it.
        </p>
      )}
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Debits must equal credits. Debit increases assets and expenses; credit increases
        liabilities, equity, and income.
      </p>
      <EntryForm
        key={source?.id ?? "new"}
        accounts={options}
        tags={tags.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
        classes={classes.map((c) => ({ id: c.id, name: c.name }))}
        contacts={flattenContacts(contacts)}
        defaultDate={toDateInput(todayUTC())}
        initial={source ? duplicateDraft(source, todayUTC()) : undefined}
        cancelHref={source ? `/transactions/${source.id}` : "/transactions"}
      />
    </div>
  );
}
