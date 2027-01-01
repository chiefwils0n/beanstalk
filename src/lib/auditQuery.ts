import type { AuditEvent, PrismaClient } from "@prisma/client";
import { withDiffs, type AuditChange } from "./audit";
import { prisma } from "./db";
import { pageWindow, type PageWindow } from "./paging";

export const AUDIT_PAGE_SIZE = 100;
export type AuditRow = AuditEvent & { changes?: AuditChange[] };

const newestFirst = [{ createdAt: "desc" as const }, { id: "desc" as const }];

/** One page of a business's audit log, newest first. Out-of-range pages give the nearest one. */
export async function auditPage(
  businessId: string,
  wanted: number,
  { db = prisma, size = AUDIT_PAGE_SIZE }: { db?: PrismaClient; size?: number } = {}
): Promise<{ rows: AuditRow[]; window: PageWindow }> {
  const window = pageWindow(await db.auditEvent.count({ where: { businessId } }), wanted, size);
  const events = await db.auditEvent.findMany({
    where: { businessId },
    orderBy: newestFirst,
    skip: window.skip,
    take: size,
  });
  // An entry's changes are found by comparing with its previous event, which may be on a later page.
  const entryIds = [...new Set(events.flatMap((e) => (!e.subject && e.entryId ? [e.entryId] : [])))];
  const history = await db.auditEvent.findMany({ where: { businessId, entryId: { in: entryIds } } });
  const changes = new Map(withDiffs(history).map((e) => [e.id, e.changes]));
  const rows = withDiffs(events).map((e) => ({ ...e, changes: changes.get(e.id) ?? e.changes }));
  return { rows, window };
}

/** The whole log as spreadsheet rows, newest first. */
export async function auditExport(businessId: string, db: PrismaClient = prisma): Promise<(string | number)[][]> {
  const events = withDiffs(await db.auditEvent.findMany({ where: { businessId }, orderBy: newestFirst }));
  return [
    ["When", "Who", "Action", "What", "Name", "Amount", "Changes"],
    ...events.map((e): (string | number)[] => [
      timestamp(e.createdAt),
      plainText(e.userName ?? ""),
      e.action.toLowerCase(),
      e.subject ?? "Transaction",
      plainText(e.memo),
      e.subject && !e.amount ? "" : e.amount,
      (e.changes ?? []).map(changeText).join("; "),
    ]),
  ];
}

function changeText(change: AuditChange): string {
  if (change.kind === "line-added") return `Added line: ${change.text}`;
  if (change.kind === "line-removed") return `Removed line: ${change.text}`;
  return change.from ? `${change.label}: ${change.from} → ${change.to}` : `${change.label}: ${change.to}`;
}

/** Local time, in a form that sorts and that spreadsheets read as a date. */
function timestamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
  );
}

/** Keep a spreadsheet from running typed-in text as a formula. */
const plainText = (value: string) => (/^[=+\-@]/.test(value) ? `'${value}` : value);
