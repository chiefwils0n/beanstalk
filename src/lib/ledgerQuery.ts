import type { Prisma, PrismaClient } from "@prisma/client";
import { accountWithDescendants } from "./accounting";
import { contactWithDescendants } from "./contacts";
import { prisma } from "./db";
import { pageWindow } from "./paging";

export const LEDGER_PAGE_SIZE = 200;

export type LedgerFilter = {
  from?: Date;
  to?: Date;
  account?: string;
  /** Any non-empty value also matches the accounts nested under `account`. */
  subaccounts?: string;
  /** A class id, or "none" for lines without a class. */
  class?: string;
  /** Includes the contacts nested under this one. */
  contact?: string;
};

const include = { entry: true, account: true, class: true, contact: true } satisfies Prisma.JournalLineInclude;
// The ids settle ties, so a line can't repeat or go missing between pages.
const oldestFirst: Prisma.JournalLineOrderByWithRelationInput[] = [
  { entry: { date: "asc" } },
  { entry: { createdAt: "asc" } },
  { entryId: "asc" },
  { id: "asc" },
];

/** Which posted lines the General Ledger covers. The report and its export both use this. */
async function ledgerWhere(businessId: string, filter: LedgerFilter): Promise<Prisma.JournalLineWhereInput> {
  const { from, to, account, subaccounts, contact } = filter;
  return {
    accountId: account
      ? { in: subaccounts ? await accountWithDescendants(businessId, account) : [account] }
      : undefined,
    classId: filter.class === "none" ? null : filter.class || undefined,
    contactId: contact ? { in: await contactWithDescendants(businessId, contact) } : undefined,
    entry: { businessId, status: "POSTED", date: { gte: from, lte: to } },
  };
}

/** One page of the ledger, oldest first. */
export async function ledgerPage(
  businessId: string,
  filter: LedgerFilter,
  wanted: number,
  { db = prisma, size = LEDGER_PAGE_SIZE }: { db?: PrismaClient; size?: number } = {}
) {
  const where = await ledgerWhere(businessId, filter);
  const window = pageWindow(await db.journalLine.count({ where }), wanted, size);
  const lines = await db.journalLine.findMany({ where, include, orderBy: oldestFirst, skip: window.skip, take: size });
  return { lines, window };
}

/** Every line of the ledger, oldest first. */
export async function ledgerLines(businessId: string, filter: LedgerFilter, db: PrismaClient = prisma) {
  return db.journalLine.findMany({ where: await ledgerWhere(businessId, filter), include, orderBy: oldestFirst });
}
