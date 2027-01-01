import { prisma } from "../../../lib/db";
import { requireBusiness } from "../../../lib/business";
import { AuditList } from "../../../components/AuditList";
import { withDiffs } from "../../../lib/audit";

export default async function AuditLogPage() {
  const business = await requireBusiness();
  const events = await prisma.auditEvent.findMany({
    where: { businessId: business.id },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return (
    <div className="flex max-w-5xl flex-col gap-4">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        The latest 200 changes to this business and its books: who made them, when, and what
        changed. Deleted records stay in the log. Changes made before logins have no name.
      </p>
      <div className="card overflow-x-auto p-0">
        <AuditList events={withDiffs(events)} linkEntries />
      </div>
    </div>
  );
}
