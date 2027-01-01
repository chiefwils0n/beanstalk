import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./db";
import { pageWindow } from "./paging";

export const TRANSACTION_PAGE_SIZE = 100;
export const TRANSACTION_SORTS = ["date", "memo", "accounts", "amount", "status"] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];

const include = {
  lines: { include: { account: true } },
  tags: { include: { tag: true } },
} satisfies Prisma.JournalEntryInclude;

type SortableEntry = {
  status: string;
  lines: { debit: number; cleared: string; accountId: string; account: { name: string } }[];
};

/**
 * What a row shows that isn't stored on the entry. Reconcile status is per
 * account: when filtered to accounts, judge only their lines, otherwise all.
 */
function derive(entry: SortableEntry, accountIds: Set<string> | null) {
  const amount = entry.lines.reduce((s, l) => s + l.debit, 0);
  const accountsLabel = [...new Set(entry.lines.map((l) => l.account.name))].join(", ");
  const relevant = accountIds ? entry.lines.filter((l) => accountIds.has(l.accountId)) : entry.lines;
  const status: "void" | "R" | "C" | "" =
    entry.status === "VOID"
      ? "void"
      : relevant.some((l) => l.cleared === "RECONCILED")
        ? "R"
        : relevant.some((l) => l.cleared === "CLEARED")
          ? "C"
          : "";
  return { amount, accountsLabel, status };
}
type Derived = ReturnType<typeof derive>;

const STATUS_RANK = { void: 0, "": 1, C: 2, R: 3 };
const COMPARE: Record<Exclude<TransactionSort, "date" | "memo">, (a: Derived, b: Derived) => number> = {
  amount: (a, b) => a.amount - b.amount,
  accounts: (a, b) => a.accountsLabel.localeCompare(b.accountsLabel),
  status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status],
};

/** One page of the matching transactions, sorted across all of them and not just the page. */
export async function transactionPage(
  where: Prisma.JournalEntryWhereInput,
  {
    sort,
    dir,
    page: wanted,
    accountIds = null,
    size = TRANSACTION_PAGE_SIZE,
    db = prisma,
  }: {
    sort: TransactionSort;
    dir: "asc" | "desc";
    page: number;
    accountIds?: Set<string> | null;
    size?: number;
    db?: PrismaClient;
  }
) {
  const window = pageWindow(await db.journalEntry.count({ where }), wanted, size);
  const newest: Prisma.JournalEntryOrderByWithRelationInput[] = [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }];
  const withDerived = <T extends SortableEntry>(entry: T) => ({ entry, ...derive(entry, accountIds) });

  if (sort === "date" || sort === "memo") {
    const entries = await db.journalEntry.findMany({
      where,
      orderBy: sort === "memo" ? [{ memo: dir }, ...newest] : [{ date: dir }, { createdAt: dir }, { id: dir }],
      skip: window.skip,
      take: size,
      include,
    });
    return { rows: entries.map(withDerived), window };
  }

  // These columns are worked out from the lines, so the database can't sort by them.
  const all = await db.journalEntry.findMany({
    where,
    orderBy: newest,
    select: {
      id: true,
      status: true,
      lines: { select: { debit: true, cleared: true, accountId: true, account: { select: { name: true } } } },
    },
  });
  const flip = dir === "asc" ? 1 : -1;
  const ids = all
    .map(withDerived)
    .sort((a, b) => flip * COMPARE[sort](a, b))
    .slice(window.skip, window.skip + size)
    .map((r) => r.entry.id);
  const byId = new Map((await db.journalEntry.findMany({ where: { id: { in: ids } }, include })).map((e) => [e.id, e]));
  return { rows: ids.flatMap((id) => byId.get(id) ?? []).map(withDerived), window };
}
