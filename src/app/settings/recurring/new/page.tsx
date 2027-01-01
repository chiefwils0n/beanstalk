import { prisma } from "../../../../lib/db";
import { requireEditableBusiness } from "../../../../lib/business";
import { flattenAccounts } from "../../../../lib/accounting";
import { flattenContacts } from "../../../../lib/contacts";
import { toDateInput, todayUTC } from "../../../../lib/money";
import { RecurringForm } from "../../../../components/RecurringForm";

export default async function NewRecurringPage() {
  const business = await requireEditableBusiness();
  const [accounts, classes, contacts] = await Promise.all([
    prisma.account.findMany({ where: { businessId: business.id, isArchived: false } }),
    prisma.class.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
    prisma.contact.findMany({
      where: { businessId: business.id },
      include: { type: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-xl font-bold tracking-tight">New recurring transaction</h2>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        The lines below are posted as a journal entry on each scheduled date — e.g. rent: debit
        Rent &amp; Lease, credit Checking.
      </p>
      <RecurringForm
        accounts={flattenAccounts(accounts)}
        classes={classes.map((c) => ({ id: c.id, name: c.name }))}
        contacts={flattenContacts(contacts)}
        defaultDate={toDateInput(todayUTC())}
      />
    </div>
  );
}
