import "server-only";
import type { Prisma } from "@prisma/client";
import { currentActor } from "./auth";
import * as core from "./auditCore";
import { prisma } from "./db";

// The audit log, under the name of whoever is signed in. A change and its
// record are saved together: if either fails, neither happens.

type Tx = Prisma.TransactionClient;

export async function recordEntryAudit(tx: Tx, action: string, entry: Parameters<typeof core.writeEntryAudit>[3]) {
  await core.writeEntryAudit(tx, await currentActor(tx), action, entry);
}

/** Update or delete one record, and log it. */
export function audited<T>(kind: core.AuditKind, id: string, change: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction((tx) => auditedIn(tx, kind, id, () => change(tx)));
}

/** The same, inside a transaction that's already open. */
export async function auditedIn<T>(tx: Tx, kind: core.AuditKind, id: string, change: () => Promise<T>): Promise<T> {
  return core.trackChange(tx, await currentActor(tx), kind, id, change);
}

/** Add one record, and log it. */
export function auditedCreate<T extends { id: string }>(
  kind: core.AuditKind,
  create: (tx: Tx) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const created = await create(tx);
    await recordCreated(tx, kind, created.id);
    return created;
  });
}

export async function recordCreated(tx: Tx, kind: core.AuditKind, id: string) {
  await core.writeCreated(tx, await currentActor(tx), kind, id);
}

export async function recordNote(tx: Tx, note: Parameters<typeof core.writeNote>[2]) {
  await core.writeNote(tx, await currentActor(tx), note);
}

/** For owners' changes that aren't to one business's books. Listed in Settings > Users. */
export async function recordOwnerEvent(tx: Tx, summary: string) {
  const { userName } = await currentActor(tx);
  await tx.userEvent.create({ data: { actorName: userName ?? "Someone", summary } });
}
