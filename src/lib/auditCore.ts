import type { Prisma } from "@prisma/client";
import { formatDate, formatMoney, toDateInput } from "./money";
import { openTaxId } from "./taxIdCrypto";

// What goes in the audit log. Everything takes the database and the person, so
// it can be tested alone; actions use the helpers in auditLog.ts.
//
// Journal entries store a full snapshot (see audit.ts). Everything else stores
// its fields in words, or for an update, just the fields that changed.

type Db = Prisma.TransactionClient;
export type Actor = { userId: string | null; userName: string | null };
export type FieldChange = { label: string; from: string; to: string };

// ----------------------------------------------------------- journal entries

export const ENTRY_AUDIT_INCLUDE = {
  lines: { include: { account: true, class: true, contact: true } },
  tags: { include: { tag: true } },
} satisfies Prisma.JournalEntryInclude;

type EntryForAudit = Prisma.JournalEntryGetPayload<{ include: typeof ENTRY_AUDIT_INCLUDE }>;

/** Record a change to a journal entry. Before deleting one, not after. */
export async function writeEntryAudit(db: Db, actor: Actor, action: string, entry: string | EntryForAudit) {
  const e =
    typeof entry === "string"
      ? await db.journalEntry.findUniqueOrThrow({ where: { id: entry }, include: ENTRY_AUDIT_INCLUDE })
      : entry;
  const detail = JSON.stringify({
    date: toDateInput(e.date),
    reference: e.reference,
    status: e.status,
    tags: list(e.tags.map((t) => t.tag.name)),
    lines: e.lines.map((l) => ({
      account: l.account.name,
      debit: l.debit,
      credit: l.credit,
      class: l.class?.name ?? null,
      contact: l.contact?.name ?? null,
      description: l.description ?? null,
    })),
  });
  const amount = e.lines.reduce((s, l) => s + l.debit, 0);
  await db.auditEvent.create({
    data: { businessId: e.businessId, entryId: e.id, action, memo: e.memo, amount, detail, ...actor },
  });
}

// --------------------------------------------------------- everything else

type Fields = Record<string, string | null | undefined>;
type Described = {
  businessId: string;
  name: string;
  amount?: number;
  fields: Fields;
  /** Compared, but never written down: the log only says they changed. */
  secrets?: Fields;
};

const word = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");
const day = (date: Date | null) => date && formatDate(date);
const list = (names: string[]) => names.sort().join(", ") || null;
const named = { select: { name: true } } as const;
const taxId = (stored: string | null) => {
  const { value, locked } = openTaxId(stored);
  return locked ? stored : value;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Each kind of record in words. The label is what the log calls it. */
const KINDS = {
  account: {
    label: "Account",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const a = await db.account.findUnique({ where: { id }, include: { parent: named } });
      return (
        a && {
          businessId: a.businessId,
          name: a.name,
          fields: {
            Name: a.name,
            Type: word(a.type),
            Code: a.code,
            Parent: a.parent?.name,
            "Tax line": a.taxLine,
            Description: a.description,
            "Cash flow section": a.cashFlow && word(a.cashFlow),
            Archived: a.isArchived ? "Yes" : "No",
          },
        }
      );
    },
  },
  bill: {
    // A bill's lines are in its ledger entry, which is logged on its own.
    label: "Bill",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const b = await db.bill.findUnique({ where: { id }, include: { vendor: named } });
      return (
        b && {
          businessId: b.businessId,
          name: `${b.number ? `${b.number} — ` : ""}${b.vendor.name}`,
          amount: b.total,
          fields: { Status: word(b.status), "Due date": day(b.dueDate), Notes: b.notes },
        }
      );
    },
  },
  budget: {
    label: "Budget",
    /** The id is "<business id>:<year>". */
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const [businessId, year] = id.split(":");
      const rows = await db.budget.findMany({
        where: { businessId, year: Number(year), amount: { not: 0 } },
        include: { account: named },
        orderBy: { month: "asc" },
      });
      const byAccount = new Map<string, { month: number; amount: number }[]>();
      for (const r of rows) byAccount.set(r.account.name, [...(byAccount.get(r.account.name) ?? []), r]);
      const fields: Fields = {};
      for (const [name, months] of byAccount) {
        const even = months.length === 12 && months.every((m) => m.amount === months[0].amount);
        fields[name] = even
          ? `${formatMoney(months[0].amount)} a month`
          : months.map((m) => `${MONTHS[m.month - 1]} ${formatMoney(m.amount)}`).join(", ");
      }
      return { businessId, name: year, fields };
    },
  },
  business: {
    label: "Business",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const b = await db.business.findUnique({ where: { id } });
      return (
        b && {
          businessId: b.id,
          name: b.name,
          fields: {
            Name: b.name,
            "Legal name": b.legalName,
            Address: b.address,
            City: b.city,
            State: b.state,
            ZIP: b.zip,
            Phone: b.phone,
            "Fiscal year starts": MONTHS[b.fiscalYearStart - 1],
          },
          secrets: { "Tax ID": b.taxId },
        }
      );
    },
  },
  class: {
    label: "Class",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const c = await db.class.findUnique({ where: { id } });
      return c && { businessId: c.businessId, name: c.name, fields: { Name: c.name, State: c.state } };
    },
  },
  closingDate: {
    label: "Closing date",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const b = await db.business.findUnique({ where: { id } });
      return b && { businessId: b.id, name: b.name, fields: { "Books closed through": day(b.lockDate) } };
    },
  },
  contact: {
    label: "Contact",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const c = await db.contact.findUnique({ where: { id }, include: { type: named, parent: named } });
      return (
        c && {
          businessId: c.businessId,
          name: c.name,
          fields: {
            Name: c.name,
            Type: c.type?.name,
            "Nested under": c.parent?.name,
            "First name": c.firstName,
            "Last name": c.lastName,
            Company: c.company,
            Email: c.email,
            Phone: c.phone,
            Address: c.address,
            City: c.city,
            State: c.state,
            ZIP: c.zip,
            Notes: c.notes,
          },
          secrets: { "Tax ID": taxId(c.taxId) },
        }
      );
    },
  },
  contactType: {
    label: "Contact type",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const t = await db.contactType.findUnique({ where: { id } });
      return t && { businessId: t.businessId, name: t.name, fields: { Name: t.name, Color: t.color } };
    },
  },
  document: {
    label: "Document",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const d = await db.document.findUnique({
        where: { id },
        include: { entry: { select: { memo: true } }, invoice: { select: { number: true } } },
      });
      return (
        d && {
          businessId: d.businessId,
          name: d.name,
          fields: { Category: word(d.category), Transaction: d.entry?.memo, Invoice: d.invoice?.number },
        }
      );
    },
  },
  fixedAsset: {
    label: "Fixed asset",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const a = await db.fixedAsset.findUnique({ where: { id }, include: { class: named } });
      return (
        a && {
          businessId: a.businessId,
          name: a.name,
          amount: a.cost,
          fields: {
            Name: a.name,
            Class: a.class?.name,
            Category: word(a.category),
            "Placed in service": day(a.placedInService),
            Cost: formatMoney(a.cost),
            "Life in years": String(a.lifeYears),
            Convention: word(a.convention),
            Disposed: day(a.disposedAt),
            Notes: a.notes,
          },
        }
      );
    },
  },
  importRule: {
    label: "Import rule",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const r = await db.importRule.findUnique({ where: { id }, include: { category: named } });
      return r && { businessId: r.businessId, name: r.match, fields: { Text: r.match, Category: r.category.name } };
    },
  },
  invoice: {
    label: "Invoice",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const i = await db.invoice.findUnique({
        where: { id },
        include: { customer: named, items: { include: { account: named, class: named } } },
      });
      return (
        i && {
          businessId: i.businessId,
          name: `${i.number} — ${i.customer.name}`,
          amount: i.total,
          fields: {
            Status: word(i.status),
            "Issue date": day(i.issueDate),
            "Due date": day(i.dueDate),
            Notes: i.notes,
            Items: list(
              i.items.map((l) =>
                [l.description, `${l.quantity} × ${formatMoney(l.unitPrice)}`, l.account.name, l.class?.name]
                  .filter(Boolean)
                  .join(" · ")
              )
            ),
          },
        }
      );
    },
  },
  loan: {
    label: "Loan",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const l = await db.loan.findUnique({
        where: { id },
        include: { lender: named, liabilityAccount: named, interestAccount: named, paymentAccount: named, replaces: named },
      });
      return (
        l && {
          businessId: l.businessId,
          name: l.name,
          amount: l.principal,
          fields: {
            Status: word(l.status),
            "Closing note": l.closureNote,
            Lender: l.lender?.name,
            Principal: formatMoney(l.principal),
            Rate: `${l.annualRate}%`,
            "Term in months": String(l.termMonths),
            "First payment": day(l.firstPaymentDate),
            Payment: formatMoney(l.payment),
            "Loan account": l.liabilityAccount.name,
            "Interest account": l.interestAccount.name,
            "Paid from": l.paymentAccount.name,
            Replaces: l.replaces?.name,
            Notes: l.notes,
          },
        }
      );
    },
  },
  loanPayment: {
    label: "Loan payment",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const p = await db.loanPayment.findUnique({
        where: { id },
        include: { loan: { select: { name: true, businessId: true } } },
      });
      return (
        p && {
          businessId: p.loan.businessId,
          name: p.loan.name,
          amount: p.principal + p.interest,
          fields: { Date: day(p.date), Principal: formatMoney(p.principal), Interest: formatMoney(p.interest) },
        }
      );
    },
  },
  partner: {
    label: "Partner",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const p = await db.partner.findUnique({ where: { id }, include: { contact: named } });
      return (
        p && {
          businessId: p.businessId,
          name: p.name,
          fields: { Name: p.name, Ownership: `${p.ownershipPct}%`, Contact: p.contact?.name },
        }
      );
    },
  },
  reconciliation: {
    label: "Reconciliation",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const r = await db.reconciliation.findUnique({
        where: { id },
        include: { account: named, _count: { select: { lines: true } } },
      });
      return (
        r && {
          businessId: r.businessId,
          name: `${r.account.name} to ${formatDate(r.statementDate)}`,
          amount: r.endingBalance,
          fields: { "Ending balance": formatMoney(r.endingBalance), Transactions: String(r._count.lines) },
        }
      );
    },
  },
  recurring: {
    label: "Recurring",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const r = await db.recurringTransaction.findUnique({
        where: { id },
        include: { lines: { include: { account: named, class: named, contact: named } } },
      });
      return (
        r && {
          businessId: r.businessId,
          name: r.name,
          amount: r.lines.reduce((s, l) => s + l.debit, 0),
          fields: {
            Name: r.name,
            Memo: r.memo,
            Repeats: r.interval === 1 ? word(r.frequency) : `${word(r.frequency)}, every ${r.interval}`,
            "Next date": day(r.nextRun),
            "End date": day(r.endDate),
            "Posts by itself": r.autoPost ? "Yes" : "No",
            Active: r.isActive ? "Yes" : "No",
            Lines: list(
              r.lines.map((l) =>
                [
                  l.account.name,
                  l.debit ? `Dr ${formatMoney(l.debit)}` : `Cr ${formatMoney(l.credit)}`,
                  l.class?.name,
                  l.contact?.name,
                  l.description,
                ]
                  .filter(Boolean)
                  .join(" · ")
              )
            ),
          },
        }
      );
    },
  },
  tag: {
    label: "Tag",
    describe: async (db: Db, id: string): Promise<Described | null> => {
      const t = await db.tag.findUnique({ where: { id } });
      return t && { businessId: t.businessId, name: t.name, fields: { Name: t.name, Color: t.color } };
    },
  },
};
export type AuditKind = keyof typeof KINDS;

function changedFields(before: Described, after: Described): FieldChange[] {
  const changes: FieldChange[] = [];
  const labels = (a: Fields = {}, b: Fields = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const label of labels(before.fields, after.fields)) {
    const from = before.fields[label] || "—";
    const to = after.fields[label] || "—";
    if (from !== to) changes.push({ label, from, to });
  }
  for (const label of labels(before.secrets, after.secrets)) {
    const from = before.secrets?.[label] || null;
    const to = after.secrets?.[label] || null;
    if (from !== to) changes.push({ label, from: from ? "old number" : "—", to: to ? "new number" : "—" });
  }
  return changes;
}

async function writeChange(db: Db, actor: Actor, kind: AuditKind, before: Described | null, after: Described | null) {
  const now = after ?? before;
  if (!now) return;
  const changes = before && after ? changedFields(before, after) : undefined;
  if (changes?.length === 0) return;
  await db.auditEvent.create({
    data: {
      businessId: now.businessId,
      subject: KINDS[kind].label,
      action: !before ? "CREATED" : !after ? "DELETED" : "UPDATED",
      memo: now.name,
      amount: now.amount ?? 0,
      detail: JSON.stringify(changes ? { changes } : { fields: now.fields }),
      ...actor,
    },
  });
}

/** Make a change to one record and log what it did. Nothing is logged if nothing changed. */
export async function trackChange<T>(db: Db, actor: Actor, kind: AuditKind, id: string, change: () => Promise<T>): Promise<T> {
  const before = await KINDS[kind].describe(db, id);
  const result = await change();
  await writeChange(db, actor, kind, before, await KINDS[kind].describe(db, id));
  return result;
}

export async function writeCreated(db: Db, actor: Actor, kind: AuditKind, id: string) {
  await writeChange(db, actor, kind, null, await KINDS[kind].describe(db, id));
}

/** For a change that isn't to one record, such as ticking off bank lines. */
export async function writeNote(
  db: Db,
  actor: Actor,
  note: { businessId: string; subject: string; memo: string; changes: FieldChange[] }
) {
  const { changes, ...rest } = note;
  await db.auditEvent.create({ data: { ...rest, action: "UPDATED", detail: JSON.stringify({ changes }), ...actor } });
}
