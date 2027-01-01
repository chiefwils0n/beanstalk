import type { Prisma, PrismaClient } from "@prisma/client";

// Roles and who can reach which business, with no knowledge of requests (see
// access.ts for those). Everything takes the database, so it can be tested alone.

export const ROLES = ["viewer", "bookkeeper"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = { viewer: "Viewer", bookkeeper: "Bookkeeper" };

export const isRole = (value: unknown): value is Role => (ROLES as readonly unknown[]).includes(value);

type Db = PrismaClient | Prisma.TransactionClient;
const scope = { select: { businessId: true } } as const;

/** How to find the business a record belongs to. */
const OWNER_OF = {
  account: (db: Db, id: string) => db.account.findUnique({ where: { id }, ...scope }),
  class: (db: Db, id: string) => db.class.findUnique({ where: { id }, ...scope }),
  contact: (db: Db, id: string) => db.contact.findUnique({ where: { id }, ...scope }),
  contactType: (db: Db, id: string) => db.contactType.findUnique({ where: { id }, ...scope }),
  document: (db: Db, id: string) => db.document.findUnique({ where: { id }, ...scope }),
  entry: (db: Db, id: string) => db.journalEntry.findUnique({ where: { id }, ...scope }),
  invoice: (db: Db, id: string) => db.invoice.findUnique({ where: { id }, ...scope }),
  loan: (db: Db, id: string) => db.loan.findUnique({ where: { id }, ...scope }),
  loanPayment: async (db: Db, id: string) =>
    (await db.loanPayment.findUnique({ where: { id }, select: { loan: scope } }))?.loan ?? null,
  reconciliation: (db: Db, id: string) => db.reconciliation.findUnique({ where: { id }, ...scope }),
  recurring: (db: Db, id: string) => db.recurringTransaction.findUnique({ where: { id }, ...scope }),
  tag: (db: Db, id: string) => db.tag.findUnique({ where: { id }, ...scope }),
};
export type RecordKind = keyof typeof OWNER_OF;

export async function businessOf(db: Db, kind: RecordKind, id: string): Promise<string | null> {
  return id ? ((await OWNER_OF[kind](db, id))?.businessId ?? null) : null;
}

const COUNT_IN = {
  account: (db: Db, businessId: string, id: { in: string[] }) => db.account.count({ where: { id, businessId } }),
  class: (db: Db, businessId: string, id: { in: string[] }) => db.class.count({ where: { id, businessId } }),
  contact: (db: Db, businessId: string, id: { in: string[] }) => db.contact.count({ where: { id, businessId } }),
  contactType: (db: Db, businessId: string, id: { in: string[] }) => db.contactType.count({ where: { id, businessId } }),
  entry: (db: Db, businessId: string, id: { in: string[] }) => db.journalEntry.count({ where: { id, businessId } }),
  invoice: (db: Db, businessId: string, id: { in: string[] }) => db.invoice.count({ where: { id, businessId } }),
  line: (db: Db, businessId: string, id: { in: string[] }) => db.journalLine.count({ where: { id, entry: { businessId } } }),
  loan: (db: Db, businessId: string, id: { in: string[] }) => db.loan.count({ where: { id, businessId } }),
  tag: (db: Db, businessId: string, id: { in: string[] }) => db.tag.count({ where: { id, businessId } }),
};
export type References = Partial<Record<keyof typeof COUNT_IN, (string | null | undefined)[]>>;

/**
 * Refuse a form that points at another business's records: posting to its
 * accounts, say, or naming its contacts. Blank references are fine.
 */
export async function assertSameBusiness(db: Db, businessId: string, refs: References) {
  for (const [kind, values] of Object.entries(refs) as [keyof typeof COUNT_IN, (string | null | undefined)[]][]) {
    const ids = [...new Set(values.filter((v): v is string => !!v))];
    if (ids.length > 0 && (await COUNT_IN[kind](db, businessId, { in: ids })) !== ids.length) {
      throw new Error("Something on this form belongs to another business or was deleted. Reload the page and try again.");
    }
  }
}

// --------------------------------------------------------------- who has what

export type Grant = { owner: boolean; roles: Record<string, Role> };

/** In words, for the log: "Owner", or "Bookkeeper on Acme, Viewer on Beta". */
async function describe(db: Db, grant: Grant): Promise<string> {
  if (grant.owner) return "Owner";
  const names = await db.business.findMany({ where: { id: { in: Object.keys(grant.roles) } }, orderBy: { name: "asc" } });
  return names.map((b) => `${ROLE_LABELS[grant.roles[b.id]]} on ${b.name}`).join(", ") || "no access";
}

async function currentGrant(db: Db, userId: string): Promise<Grant> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { access: true } });
  return { owner: user.owner, roles: Object.fromEntries(user.access.map((a) => [a.businessId, a.role as Role])) };
}

/** Someone who can actually sign in must always be left in charge. */
async function assertOwnerRemains(db: Db) {
  if ((await db.user.count({ where: { owner: true, totpEnabledAt: { not: null } } })) === 0) {
    throw new AccessError("Someone has to stay an owner. Make another person an owner first.");
  }
}

/** A problem to show on the form, as opposed to a bug. */
export class AccessError extends Error {}

async function applyGrant(db: Db, userId: string, grant: Grant) {
  await db.user.update({ where: { id: userId }, data: { owner: grant.owner } });
  await db.businessAccess.deleteMany({ where: { userId } });
  if (!grant.owner) {
    const data = Object.entries(grant.roles).map(([businessId, role]) => ({ userId, businessId, role }));
    if (data.some((d) => !isRole(d.role))) throw new Error("Unknown role");
    await db.businessAccess.createMany({ data });
  }
}

/** Set access for someone just added. */
export async function grantNewUser(db: PrismaClient, actorName: string, userId: string, grant: Grant) {
  await db.$transaction(async (tx) => {
    await applyGrant(tx, userId, grant);
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.userEvent.create({ data: { actorName, summary: `Added ${user.name}: ${await describe(tx, grant)}` } });
  });
}

/** Change what someone can reach. Takes effect on their next click. */
export async function changeAccess(db: PrismaClient, actorName: string, userId: string, grant: Grant) {
  await db.$transaction(async (tx) => {
    const before = await describe(tx, await currentGrant(tx, userId));
    await applyGrant(tx, userId, grant);
    if (!grant.owner) await assertOwnerRemains(tx);
    const after = await describe(tx, grant);
    if (after === before) return;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.userEvent.create({ data: { actorName, summary: `Changed ${user.name} from ${before} to ${after}` } });
  });
}

/** Remove someone's login and sign them out. Their name stays in the audit log. */
export async function removeUser(db: PrismaClient, actorName: string, userId: string) {
  await db.$transaction(async (tx) => {
    const user = await tx.user.delete({ where: { id: userId } });
    await assertOwnerRemains(tx);
    await tx.userEvent.create({ data: { actorName, summary: `Removed ${user.name} (${user.email})` } });
  });
}
