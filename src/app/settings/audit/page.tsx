import { requireBusiness } from "../../../lib/business";
import { AuditList } from "../../../components/AuditList";
import { PageCount, Pager } from "../../../components/Pager";
import { auditPage } from "../../../lib/auditQuery";

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const business = await requireBusiness();
  const { rows, window } = await auditPage(business.id, Number((await searchParams).page ?? 1));
  const pager = <Pager window={window} href={(page) => `/settings/audit?page=${page}`} />;

  return (
    <div className="flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Every change to this business and its books: who made it, when, and what changed. Deleted
          records stay in the log. Changes made before logins have no name.
        </p>
        {window.total > 0 && (
          <a className="btn btn-sm shrink-0" href="/api/export?report=audit-log">
            Export CSV
          </a>
        )}
      </div>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <PageCount window={window} noun="change" />
        {pager}
      </div>
      <div className="card overflow-x-auto p-0">
        <AuditList events={rows} linkEntries />
      </div>
      <div className="flex justify-end empty:hidden">{pager}</div>
    </div>
  );
}
