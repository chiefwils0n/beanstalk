"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { prisma } from "./db";
import { BUSINESS_COOKIE, TXN_FILTER_COOKIE, requireBusiness, requireEditableBusiness } from "./business";
import { checkReferences, requireEditRecord, requireOwner, requireView } from "./access";
import { currentActor, requireUser } from "./auth";
import { ENTRY_AUDIT_INCLUDE } from "./auditCore";
import {
  audited,
  auditedCreate,
  auditedIn,
  recordCreated,
  recordEntryAudit,
  recordNote,
  recordOwnerEvent,
} from "./auditLog";
import { seedChartOfAccounts } from "./coa";
import { parseDate, parseMoney, toDateInput } from "./money";
import { postOccurrence, runDueRecurring, advanceDate } from "./recurring";
import { standardPayment, monthlyRate, loanPaymentFromLines, outstandingBalance } from "./loans";
import { checkBalanced } from "./ledger";
import { lockedDateError } from "./periodLock";
import { CASH_FLOW_SECTIONS } from "./cashFlow";
import { normalizeState } from "./taxByState";
import { normalizeTaxId } from "./taxId";
import { ENCRYPTED_PREFIX, sealTaxId, taxIdKeyState } from "./taxIdCrypto";
import { ASSET_CATEGORIES, ASSET_CONVENTIONS } from "./fixedAssets";
import {
  entryLinesForSplit,
  findCategoryRule,
  matchExistingLines,
  normalizeRuleText,
  parseSavedMapping,
  MAX_IMPORT_ROWS,
  MATCH_TOLERANCE_DAYS,
} from "./csvImport";
import type { Prisma } from "@prisma/client";

function str(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

// ---------------------------------------------------------------- closing date

/** Error message if any of the dates falls in the business's closed period. */
async function lockError(businessId: string, dates: Date[]): Promise<string | null> {
  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { lockDate: true } });
  return lockedDateError(business?.lockDate, dates);
}

async function assertUnlocked(businessId: string, dates: Date[]) {
  const error = await lockError(businessId, dates);
  if (error) throw new Error(error);
}

/** Set (or clear) the date the books are closed through. */
export async function setLockDate(formData: FormData) {
  await requireOwner();
  const business = await requireBusiness();
  const value = str(formData, "lockDate");
  await audited("closingDate", business.id, (tx) => tx.business.update({
    where: { id: business.id },
    data: { lockDate: value ? parseDate(value) : null },
  }));
  revalidatePath("/settings/closing");
}

// ------------------------------------------------------ transactions filter

const TXN_FILTER_FIELDS = ["period", "n", "from", "to", "account", "subaccounts", "class", "contact", "tag", "amount", "q"];

/** Apply (and remember) the Transactions filter; persists until cleared. */
export async function applyTransactionFilter(formData: FormData) {
  await requireUser();
  const params = new URLSearchParams();
  for (const key of TXN_FILTER_FIELDS) {
    const value = str(formData, key);
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  const jar = await cookies();
  if (qs) jar.set(TXN_FILTER_COOKIE, qs, { path: "/", maxAge: 60 * 60 * 24 * 365 });
  else jar.delete(TXN_FILTER_COOKIE);
  redirect(qs ? `/transactions?${qs}` : "/transactions");
}

/** Forget the saved Transactions filter and show everything. */
export async function clearTransactionFilter() {
  await requireUser();
  (await cookies()).delete(TXN_FILTER_COOKIE);
  redirect("/transactions");
}

// ---------------------------------------------------------------- businesses

export async function createBusiness(formData: FormData) {
  await requireOwner();
  const name = str(formData, "name");
  if (!name) throw new Error("Business name is required");
  const business = await auditedCreate("business", (tx) => tx.business.create({
    data: {
      name,
      legalName: str(formData, "legalName") || null,
      taxId: str(formData, "taxId") || null,
      fiscalYearStart: Number(formData.get("fiscalYearStart") || 1),
    },
  }));
  await seedChartOfAccounts(business.id);
  await prisma.contactType.createMany({
    data: [
      { businessId: business.id, name: "Customer" },
      { businessId: business.id, name: "Vendor" },
    ],
  });
  (await cookies()).set(BUSINESS_COOKIE, business.id, { maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  redirect("/");
}

export async function updateBusiness(id: string, formData: FormData) {
  await requireOwner();
  await audited("business", id, (tx) => tx.business.update({
    where: { id },
    data: {
      name: str(formData, "name"),
      legalName: str(formData, "legalName") || null,
      taxId: str(formData, "taxId") || null,
      address: str(formData, "address") || null,
      city: str(formData, "city") || null,
      state: str(formData, "state") || null,
      zip: str(formData, "zip") || null,
      phone: str(formData, "phone") || null,
      fiscalYearStart: Number(formData.get("fiscalYearStart") || 1),
    },
  }));
  revalidatePath("/", "layout");
  redirect("/settings/businesses");
}

export async function deleteBusiness(formData: FormData) {
  await requireOwner();
  const id = str(formData, "id");
  await prisma.$transaction(async (tx) => {
    const { name } = await tx.business.delete({ where: { id } });
    await recordOwnerEvent(tx, `Deleted the business ${name}`);
  });
  (await cookies()).delete(BUSINESS_COOKIE);
  revalidatePath("/", "layout");
  redirect("/settings/businesses");
}

export async function switchBusiness(id: string) {
  await requireView(id);
  (await cookies()).set(BUSINESS_COOKIE, id, { maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  redirect("/");
}

// ------------------------------------------------------------------ accounts

export async function createAccount(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  const type = str(formData, "type");
  if (!name || !type) throw new Error("Name and type are required");
  const parentId = str(formData, "parentId") || null;
  await checkReferences(business.id, { account: [parentId] });
  if (parentId) {
    const parent = await prisma.account.findUniqueOrThrow({ where: { id: parentId } });
    if (parent.type !== type) throw new Error("Sub-accounts must share their parent's type");
  }
  await auditedCreate("account", (tx) => tx.account.create({
    data: {
      businessId: business.id,
      name,
      type,
      code: str(formData, "code") || null,
      taxLine: str(formData, "taxLine") || null,
      description: str(formData, "description") || null,
      parentId,
    },
  }));
  revalidatePath("/accounts");
  redirect("/accounts");
}

export async function updateAccount(id: string, formData: FormData) {
  const businessId = await requireEditRecord("account", id);
  const account = await prisma.account.findUniqueOrThrow({ where: { id } });
  const parentId = str(formData, "parentId") || null;
  await checkReferences(businessId, { account: [parentId] });
  if (parentId === id) throw new Error("An account cannot be its own parent");
  await audited("account", id, (tx) => tx.account.update({
    where: { id },
    data: {
      name: str(formData, "name") || account.name,
      code: str(formData, "code") || null,
      taxLine: str(formData, "taxLine") || null,
      description: str(formData, "description") || null,
      parentId,
      ...(formData.has("cashFlow")
        ? {
            cashFlow: (CASH_FLOW_SECTIONS as readonly string[]).includes(str(formData, "cashFlow"))
              ? str(formData, "cashFlow")
              : null,
          }
        : {}),
    },
  }));
  revalidatePath("/accounts");
  revalidatePath("/reports/cash-flow");
  redirect("/accounts");
}

export async function setAccountArchived(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("account", id);
  const archived = str(formData, "archived") === "true";
  await audited("account", id, (tx) => tx.account.update({ where: { id }, data: { isArchived: archived } }));
  revalidatePath("/accounts");
}

export async function deleteAccount(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("account", id);
  const [lineCount, childCount] = await Promise.all([
    prisma.journalLine.count({ where: { accountId: id } }),
    prisma.account.count({ where: { parentId: id } }),
  ]);
  if (lineCount > 0) throw new Error("Account has transactions — archive it instead");
  if (childCount > 0) throw new Error("Account has sub-accounts — move or delete them first");
  await audited("account", id, (tx) => tx.account.delete({ where: { id } }));
  revalidatePath("/accounts");
}

// ---------------------------------------------------------------------- tags

export async function createTag(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  if (!name) throw new Error("Tag name is required");
  await auditedCreate("tag", (tx) => tx.tag.create({
    data: { businessId: business.id, name, color: str(formData, "color") || "#10b981" },
  }));
  revalidatePath("/settings/tags");
}

export async function updateTag(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("tag", id);
  await audited("tag", id, (tx) => tx.tag.update({
    where: { id },
    data: { name: str(formData, "name"), color: str(formData, "color") },
  }));
  revalidatePath("/settings/tags");
}

export async function deleteTag(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("tag", id);
  await audited("tag", id, (tx) => tx.tag.delete({ where: { id } }));
  revalidatePath("/settings/tags");
}

// ------------------------------------------------------------------- classes

export async function createClass(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  if (!name) throw new Error("Class name is required");
  const state = normalizeState(str(formData, "state"));
  await auditedCreate("class", (tx) => tx.class.create({ data: { businessId: business.id, name, state } }));
  revalidatePath("/settings/classes");
}

export async function updateClass(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("class", id);
  const name = str(formData, "name");
  if (!name) throw new Error("Class name is required");
  const state = normalizeState(str(formData, "state"));
  await audited("class", id, (tx) => tx.class.update({ where: { id }, data: { name, state } }));
  revalidatePath("/settings/classes");
  revalidatePath("/reports/tax-summary-by-state");
}

export async function deleteClass(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("class", id);
  // Lines keep their data; classId is nulled out by the relation's SetNull.
  await audited("class", id, (tx) => tx.class.delete({ where: { id } }));
  revalidatePath("/settings/classes");
}

// ------------------------------------------------------------------- partners

function partnerData(formData: FormData) {
  const name = str(formData, "name");
  if (!name) throw new Error("Partner name is required");
  const ownershipPct = Number(str(formData, "ownershipPct"));
  if (!Number.isFinite(ownershipPct) || ownershipPct < 0 || ownershipPct > 100) {
    throw new Error("Ownership must be a percentage between 0 and 100");
  }
  return { name, ownershipPct, contactId: str(formData, "contactId") || null };
}

export async function createPartner(formData: FormData) {
  const business = await requireEditableBusiness();
  const data = partnerData(formData);
  await checkReferences(business.id, { contact: [data.contactId] });
  await auditedCreate("partner", (tx) => tx.partner.create({ data: { businessId: business.id, ...data } }));
  revalidatePath("/settings/partners");
}

export async function updatePartner(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  const data = partnerData(formData);
  await checkReferences(business.id, { contact: [data.contactId] });
  await audited("partner", id, (tx) => tx.partner.updateMany({
    where: { id, businessId: business.id },
    data,
  }));
  revalidatePath("/settings/partners");
}

export async function deletePartner(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  await audited("partner", id, (tx) => tx.partner.deleteMany({ where: { id, businessId: business.id } }));
  revalidatePath("/settings/partners");
}

// --------------------------------------------------------------- fixed assets

/** Create a fixed asset, or update it when the form carries an id. */
export async function saveFixedAsset(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  if (!name) throw new Error("Asset name is required");
  const placed = str(formData, "placedInService");
  if (!placed) throw new Error("Placed-in-service date is required");
  const lifeYears = Number(str(formData, "lifeYears") || "0");
  if (!Number.isFinite(lifeYears) || lifeYears < 0) throw new Error("Life must be zero or more years");
  const category = str(formData, "category");
  const convention = str(formData, "convention");
  const disposed = str(formData, "disposedAt");
  const data = {
    name,
    classId: str(formData, "classId") || null,
    category: (ASSET_CATEGORIES as readonly string[]).includes(category) ? category : "OTHER",
    placedInService: parseDate(placed),
    cost: parseMoney(str(formData, "cost") || "0"),
    lifeYears,
    convention: (ASSET_CONVENTIONS as readonly string[]).includes(convention) ? convention : "MID_MONTH",
    disposedAt: disposed ? parseDate(disposed) : null,
    notes: str(formData, "notes") || null,
  };
  await checkReferences(business.id, { class: [data.classId] });
  const id = str(formData, "id");
  if (id) {
    await audited("fixedAsset", id, (tx) =>
      tx.fixedAsset.updateMany({ where: { id, businessId: business.id }, data })
    );
  }
  if (!id) await auditedCreate("fixedAsset", (tx) => tx.fixedAsset.create({ data: { businessId: business.id, ...data } }));
  revalidatePath("/settings/fixed-assets");
  redirect("/settings/fixed-assets");
}

export async function deleteFixedAsset(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  await audited("fixedAsset", id, (tx) => tx.fixedAsset.deleteMany({ where: { id, businessId: business.id } }));
  revalidatePath("/settings/fixed-assets");
}

// ------------------------------------------------------------ journal entries

export type EntryLineInput = {
  accountId: string;
  classId?: string;
  contactId?: string;
  description?: string;
  debit: number; // cents
  credit: number; // cents
};

export type EntryInput = {
  date: string; // yyyy-mm-dd
  memo: string;
  reference?: string;
  tagIds: string[];
  lines: EntryLineInput[];
};

/** The records a set of ledger lines points at, for checkReferences(). */
function lineReferences(lines: EntryLineInput[]) {
  return {
    account: lines.map((l) => l.accountId),
    class: lines.map((l) => l.classId),
    contact: lines.map((l) => l.contactId),
  };
}

function validateEntry(input: EntryInput) {
  const lines = input.lines
    .filter((l) => l.accountId && (l.debit !== 0 || l.credit !== 0))
    .map((l) => ({ ...l, classId: l.classId || undefined, contactId: l.contactId || undefined }));
  const balanceError = checkBalanced(lines);
  if (balanceError) return { error: balanceError };
  if (!input.memo.trim()) return { error: "Memo is required" };
  return { lines };
}

export async function createEntry(input: EntryInput): Promise<{ error?: string; id?: string }> {
  const business = await requireEditableBusiness();
  const result = validateEntry(input);
  if ("error" in result) return { error: result.error };
  await checkReferences(business.id, { ...lineReferences(result.lines), tag: input.tagIds });
  const locked = lockedDateError(business.lockDate, [parseDate(input.date)]);
  if (locked) return { error: locked };
  const created = await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        businessId: business.id,
        date: parseDate(input.date),
        memo: input.memo.trim(),
        reference: input.reference?.trim() || null,
        lines: { create: result.lines },
        tags: { create: input.tagIds.map((tagId) => ({ tagId })) },
      },
      include: ENTRY_AUDIT_INCLUDE,
    });
    await recordEntryAudit(tx, "CREATED", entry);
    return entry;
  });
  revalidatePath("/transactions");
  revalidatePath("/");
  return { id: created.id };
}

const RECONCILED_EDIT_MESSAGE =
  "This transaction is part of a completed reconciliation and can't be changed. Undo the reconciliation first (Reconcile → Past reconciliations → Undo).";

export async function updateEntry(id: string, input: EntryInput): Promise<{ error?: string }> {
  const businessId = await requireEditRecord("entry", id);
  const result = validateEntry(input);
  if ("error" in result) return { error: result.error };
  await checkReferences(businessId, { ...lineReferences(result.lines), tag: input.tagIds });
  // Editing recreates the lines, which would wipe reconcile status. Reconciled
  // transactions are locked; for cleared (not yet reconciled) lines we preserve
  // the flag by re-applying it to the new line on the same account.
  const existing = await prisma.journalLine.findMany({
    where: { entryId: id },
    select: { accountId: true, cleared: true },
  });
  if (existing.some((l) => l.cleared === "RECONCILED")) return { error: RECONCILED_EDIT_MESSAGE };
  const current = await prisma.journalEntry.findUnique({ where: { id }, select: { businessId: true, date: true } });
  if (!current) return { error: "Transaction not found" };
  const locked = await lockError(current.businessId, [current.date, parseDate(input.date)]);
  if (locked) return { error: locked };
  const clearedAccounts = new Set(
    existing.filter((l) => l.cleared === "CLEARED").map((l) => l.accountId)
  );
  await prisma.$transaction(async (tx) => {
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    await tx.entryTag.deleteMany({ where: { entryId: id } });
    await tx.journalEntry.update({
      where: { id },
      data: {
        date: parseDate(input.date),
        memo: input.memo.trim(),
        reference: input.reference?.trim() || null,
        lines: {
          create: result.lines.map((l) => ({
            ...l,
            cleared: clearedAccounts.has(l.accountId) ? "CLEARED" : undefined,
          })),
        },
        tags: { create: input.tagIds.map((tagId) => ({ tagId })) },
      },
    });
    await recordEntryAudit(tx, "UPDATED", id);
  });
  revalidatePath("/transactions");
  revalidatePath("/");
  return {};
}

/** Reject mutating an entry that is reconciled or dated in a closed period. */
async function assertNotReconciled(entryId: string) {
  const count = await prisma.journalLine.count({
    where: { entryId, cleared: "RECONCILED" },
  });
  if (count > 0) throw new Error(RECONCILED_EDIT_MESSAGE);
  const entry = await prisma.journalEntry.findUnique({ where: { id: entryId }, select: { businessId: true, date: true } });
  if (entry) await assertUnlocked(entry.businessId, [entry.date]);
}

export async function voidEntry(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("entry", id);
  await assertNotReconciled(id);
  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.update({ where: { id }, data: { status: "VOID" } });
    await recordEntryAudit(tx, "VOIDED", id);
  });
  revalidatePath("/transactions");
  revalidatePath("/");
}

export async function deleteEntry(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("entry", id);
  await assertNotReconciled(id);
  await prisma.$transaction(async (tx) => {
    await recordEntryAudit(tx, "DELETED", id);
    await tx.journalEntry.delete({ where: { id } });
  });
  revalidatePath("/transactions");
  revalidatePath("/");
  redirect("/transactions");
}

// ----------------------------------------------------------------- CSV import

export type ImportPreviewRow = { date: string; amount: number; description: string };
export type ImportPreview = {
  /** Per row: the existing entry that already records it, if any. */
  matches: ({ entryId: string; lineId: string; date: string; memo: string; cleared: string } | null)[];
  /**
   * Per row: a suggested category — from an import rule when one matches the
   * description, otherwise the category last used for the same description.
   */
  suggestions: (string | null)[];
  /** Per row: the text of the import rule behind the suggestion, if any. */
  ruleMatches: (string | null)[];
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Read-only look at the ledger for a parsed CSV: which rows are already in the
 * books (so importing them would double-count) and a suggested category for
 * the rest, taken from how the same description was categorized before.
 */
export async function previewImport(
  accountId: string,
  rows: ImportPreviewRow[]
): Promise<ImportPreview | { error: string }> {
  const business = await requireEditableBusiness();
  if (rows.length > MAX_IMPORT_ROWS) return { error: `Too many rows — import at most ${MAX_IMPORT_ROWS} at a time` };
  if (rows.some((r) => !ISO_DATE.test(r.date) || !Number.isSafeInteger(r.amount))) return { error: "Invalid row data" };
  const account = await prisma.account.findFirst({ where: { id: accountId, businessId: business.id } });
  if (!account) return { error: "Account not found" };
  if (rows.length === 0) return { matches: [], suggestions: [], ruleMatches: [] };

  const dates = rows.map((r) => r.date).sort();
  const pad = MATCH_TOLERANCE_DAYS * 86400000;
  const existing = await prisma.journalLine.findMany({
    where: {
      accountId,
      entry: {
        businessId: business.id,
        status: "POSTED",
        date: {
          gte: new Date(parseDate(dates[0]).getTime() - pad),
          lte: new Date(parseDate(dates[dates.length - 1]).getTime() + pad),
        },
      },
    },
    select: {
      id: true,
      debit: true,
      credit: true,
      cleared: true,
      entry: { select: { id: true, date: true, memo: true } },
    },
  });
  const matched = matchExistingLines(
    rows,
    existing.map((l) => ({ id: l.id, date: toDateInput(l.entry.date), debit: l.debit, credit: l.credit }))
  );
  const lineById = new Map(existing.map((l) => [l.id, l]));
  const matches = rows.map((_, i) => {
    const line = lineById.get(matched.get(i) ?? "");
    return line
      ? {
          entryId: line.entry.id,
          lineId: line.id,
          date: toDateInput(line.entry.date),
          memo: line.entry.memo,
          cleared: line.cleared,
        }
      : null;
  });

  // Category memory: the other side of the most recent simple (two-line)
  // entry on this account with the same memo.
  const memos = [...new Set(rows.map((r) => r.description).filter(Boolean))];
  const history = await prisma.journalEntry.findMany({
    where: { businessId: business.id, status: "POSTED", memo: { in: memos }, lines: { some: { accountId } } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    select: { memo: true, lines: { select: { accountId: true, account: { select: { isArchived: true } } } } },
  });
  const categoryByMemo = new Map<string, string>();
  for (const entry of history) {
    if (categoryByMemo.has(entry.memo) || entry.lines.length !== 2) continue;
    const other = entry.lines.find((l) => l.accountId !== accountId);
    if (other && !other.account.isArchived) categoryByMemo.set(entry.memo, other.accountId);
  }

  // Explicit rules beat memory. Rules whose category has been archived are
  // left out, so a row never gets a category it can't be imported with.
  const rules = await prisma.importRule.findMany({
    where: { businessId: business.id, category: { isArchived: false } },
    orderBy: { createdAt: "asc" },
    select: { id: true, match: true, categoryAccountId: true },
  });
  const ruleByRow = rows.map((r) => findCategoryRule(r.description, rules, accountId));
  const suggestions = rows.map(
    (r, i) => ruleByRow[i]?.categoryAccountId ?? categoryByMemo.get(r.description) ?? null
  );
  return { matches, suggestions, ruleMatches: ruleByRow.map((rule) => rule?.match ?? null) };
}

/**
 * Validate and store an import rule (create, or update when `id` is given).
 * Returns an error message instead of throwing so the import screen can show it.
 */
async function saveImportRule(input: {
  id?: string;
  match: string;
  categoryAccountId: string;
}): Promise<{ error?: string }> {
  const business = await requireEditableBusiness();
  const match = input.match.replace(/\s+/g, " ").trim();
  if (!match) return { error: "Enter the text to look for" };
  if (match.length > 200) return { error: "Rule text is too long" };
  const category = await prisma.account.findFirst({
    where: { id: input.categoryAccountId, businessId: business.id, isArchived: false },
  });
  if (!category) return { error: "Choose a category account" };
  const others = await prisma.importRule.findMany({ where: { businessId: business.id } });
  if (input.id && !others.some((r) => r.id === input.id)) return { error: "Rule not found" };
  if (others.some((r) => r.id !== input.id && normalizeRuleText(r.match) === normalizeRuleText(match))) {
    return { error: `There is already a rule for "${match}"` };
  }
  const data = { match, categoryAccountId: category.id };
  if (input.id) {
    await audited("importRule", input.id, (tx) => tx.importRule.update({ where: { id: input.id }, data }));
  } else {
    await auditedCreate("importRule", (tx) => tx.importRule.create({ data: { businessId: business.id, ...data } }));
  }
  revalidatePath("/settings/import-rules");
  return {};
}

/** Add a rule from the import review screen. */
export async function addImportRule(input: { match: string; categoryAccountId: string }) {
  await requireEditableBusiness();
  return saveImportRule(input);
}

export async function createImportRule(formData: FormData) {
  await requireEditableBusiness();
  const result = await saveImportRule({
    match: str(formData, "match"),
    categoryAccountId: str(formData, "categoryAccountId"),
  });
  if (result.error) throw new Error(result.error);
}

export async function updateImportRule(formData: FormData) {
  await requireEditableBusiness();
  const result = await saveImportRule({
    id: str(formData, "id"),
    match: str(formData, "match"),
    categoryAccountId: str(formData, "categoryAccountId"),
  });
  if (result.error) throw new Error(result.error);
}

export async function deleteImportRule(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  await audited("importRule", id, (tx) => tx.importRule.deleteMany({ where: { id, businessId: business.id } }));
  revalidatePath("/settings/import-rules");
}

export type ImportRowInput = {
  date: string; // yyyy-mm-dd
  memo: string;
  reference?: string;
  amount: number; // signed cents; positive = money into the account
  categoryAccountId: string;
  /**
   * Split the row across several categories instead of `categoryAccountId`.
   * Amounts are cents in the row's direction and must add up to its amount.
   */
  splits?: { categoryAccountId: string; amount: number }[];
};

/**
 * Post each CSV row as a journal entry between the imported account and its
 * category (or categories, for a split row). All-or-nothing: any invalid row
 * aborts the whole import.
 *
 * `markCleared` posts the imported account's side as CLEARED, since the row
 * came from the bank's own records. `clearLineIds` are existing lines on that
 * account the file also confirms ("already in books"); only uncleared ones are
 * touched — never a reconciled line. `savedMapping` remembers the file's
 * column layout on the account for next time.
 */
export async function importTransactions(input: {
  accountId: string;
  rows: ImportRowInput[];
  markCleared?: boolean;
  clearLineIds?: string[];
  savedMapping?: string;
}): Promise<{ error?: string; imported?: number; cleared?: number; loanPayments?: number }> {
  const business = await requireEditableBusiness();
  const { accountId, rows } = input;
  const clearLineIds = (input.clearLineIds ?? []).filter((id) => typeof id === "string").slice(0, MAX_IMPORT_ROWS);
  const savedMapping =
    input.savedMapping && input.savedMapping.length <= 4000 && parseSavedMapping(input.savedMapping)
      ? input.savedMapping
      : null;
  if (rows.length === 0 && clearLineIds.length === 0) return { error: "Nothing to import" };
  if (rows.length > MAX_IMPORT_ROWS) return { error: `Too many rows — import at most ${MAX_IMPORT_ROWS} at a time` };

  const accounts = await prisma.account.findMany({
    where: { businessId: business.id, isArchived: false },
    select: { id: true },
  });
  const validIds = new Set(accounts.map((a) => a.id));
  if (!validIds.has(accountId)) return { error: "Account not found" };

  const entries: {
    date: Date;
    memo: string;
    reference: string | null;
    lines: (EntryLineInput & { cleared?: string })[];
  }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const label = `Row ${i + 1}${row.memo ? ` (${row.memo.slice(0, 40)})` : ""}`;
    if (!ISO_DATE.test(row.date)) return { error: `${label}: invalid date` };
    let date: Date;
    try {
      date = parseDate(row.date);
    } catch {
      return { error: `${label}: invalid date` };
    }
    const parts = row.splits?.length
      ? row.splits
      : [{ categoryAccountId: row.categoryAccountId, amount: Math.abs(row.amount) }];
    if (parts.some((p) => !validIds.has(p.categoryAccountId))) return { error: `${label}: choose a category account` };
    const built = entryLinesForSplit(row.amount, accountId, parts);
    if ("error" in built) return { error: `${label}: ${built.error}` };
    const checked = validateEntry({
      date: row.date,
      memo: row.memo,
      reference: row.reference,
      tagIds: [],
      lines: built.lines,
    });
    if ("error" in checked) return { error: `${label}: ${checked.error}` };
    entries.push({
      date,
      memo: row.memo.trim(),
      reference: row.reference?.trim() || null,
      lines: input.markCleared
        ? checked.lines.map((l) => (l.accountId === accountId ? { ...l, cleared: "CLEARED" } : l))
        : checked.lines,
    });
  }

  const locked = lockedDateError(business.lockDate, entries.map((e) => e.date));
  if (locked) return { error: locked };

  // A row that pays down a loan (a split into principal and interest, say) is
  // also recorded on that loan, so it shows in the loan's payment history.
  const loans = await prisma.loan.findMany({
    where: { businessId: business.id, status: "ACTIVE" },
    select: { id: true, liabilityAccountId: true, interestAccountId: true, payment: true },
  });

  let cleared = 0;
  let loanPayments = 0;
  const loanIds = new Set<string>();
  await prisma.$transaction(
    async (tx) => {
      if (clearLineIds.length > 0) {
        const result = await tx.journalLine.updateMany({
          where: {
            id: { in: clearLineIds },
            accountId,
            cleared: "NONE",
            entry: { businessId: business.id, status: "POSTED" },
          },
          data: { cleared: "CLEARED" },
        });
        cleared = result.count;
        if (cleared > 0) await recordChecked(tx, business.id, accountId, cleared, 0);
      }
      if (savedMapping) {
        await tx.account.update({ where: { id: accountId }, data: { importMapping: savedMapping } });
      }
      for (const entry of entries) {
        const created = await tx.journalEntry.create({
          data: {
            businessId: business.id,
            date: entry.date,
            memo: entry.memo,
            reference: entry.reference,
            lines: { create: entry.lines },
          },
          include: ENTRY_AUDIT_INCLUDE,
        });
        await recordEntryAudit(tx, "CREATED", created);
        const paid = loanPaymentFromLines(entry.lines, loans);
        const moneyOut = entry.lines.some((l) => l.accountId === accountId && l.credit > 0);
        if (paid && moneyOut) {
          const loan = loans.find((l) => l.id === paid.loanId)!;
          // "Extra" is principal beyond the scheduled payment; a payment with
          // no interest is all extra, as with a principal-only payment.
          const scheduled = paid.interest > 0 ? Math.max(loan.payment - paid.interest, 0) : 0;
          await tx.loanPayment.create({
            data: {
              loanId: paid.loanId,
              date: entry.date,
              interest: paid.interest,
              principal: paid.principal,
              extra: Math.max(0, paid.principal - scheduled),
              entryId: created.id,
            },
          });
          loanPayments++;
          loanIds.add(paid.loanId);
        }
      }
    },
    { timeout: 120000 }
  );
  revalidatePath("/transactions");
  revalidatePath("/transactions/import");
  revalidatePath("/reconcile");
  revalidatePath("/");
  if (loanPayments > 0) {
    revalidatePath("/loans");
    for (const id of loanIds) revalidatePath(`/loans/${id}`);
  }
  return { imported: entries.length, cleared, loanPayments };
}

// ------------------------------------------------------------------ contacts

function contactData(formData: FormData) {
  const firstName = str(formData, "firstName") || null;
  const lastName = str(formData, "lastName") || null;
  const company = str(formData, "company") || null;
  const explicit = str(formData, "name");
  const name =
    explicit || company || [firstName, lastName].filter(Boolean).join(" ").trim();
  return {
    typeId: str(formData, "typeId") || null,
    parentId: str(formData, "parentId") || null,
    name,
    firstName,
    lastName,
    company,
    email: str(formData, "email") || null,
    phone: str(formData, "phone") || null,
    address: str(formData, "address") || null,
    city: str(formData, "city") || null,
    state: str(formData, "state") || null,
    zip: str(formData, "zip") || null,
    taxId: normalizeTaxId(str(formData, "taxId")),
    notes: str(formData, "notes") || null,
  };
}

/**
 * The value to store for a tax ID: encrypted when a key is configured. If the
 * key has gone missing while encrypted tax IDs exist, refuse rather than write
 * this one in plain text beside them.
 */
async function taxIdForStorage(plain: string | null): Promise<string | null> {
  if (!plain) return null;
  const state = taxIdKeyState();
  if (!state.key && !state.error) {
    const encrypted = await prisma.contact.count({ where: { taxId: { startsWith: ENCRYPTED_PREFIX } } });
    if (encrypted > 0) {
      throw new Error("The tax ID encryption key is missing, so the tax ID was not saved. Restore the key and try again.");
    }
  }
  return sealTaxId(plain);
}

export async function createContact(formData: FormData) {
  const business = await requireEditableBusiness();
  const data = contactData(formData);
  await checkReferences(business.id, { contactType: [data.typeId], contact: [data.parentId] });
  if (!data.name) throw new Error("Provide a display name, company, or first/last name");
  const taxId = await taxIdForStorage(data.taxId);
  await auditedCreate("contact", (tx) => tx.contact.create({ data: { businessId: business.id, ...data, taxId } }));
  revalidatePath("/contacts");
  redirect("/contacts");
}

export async function updateContact(id: string, formData: FormData) {
  const businessId = await requireEditRecord("contact", id);
  const data = contactData(formData);
  await checkReferences(businessId, { contactType: [data.typeId], contact: [data.parentId] });
  if (!data.name) throw new Error("Provide a display name, company, or first/last name");
  if (data.parentId === id) throw new Error("A contact cannot be its own parent");
  // A tax ID the form couldn't decrypt was shown blank: leaving it blank keeps the stored value.
  const keepTaxId = str(formData, "taxIdLocked") === "1" && !data.taxId;
  const { taxId, ...rest } = data;
  const saved = keepTaxId ? rest : { ...rest, taxId: await taxIdForStorage(taxId) };
  await audited("contact", id, (tx) => tx.contact.update({ where: { id }, data: saved }));
  revalidatePath("/contacts");
  redirect("/contacts");
}

// -------------------------------------------------------------- contact types

export async function createContactType(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  if (!name) throw new Error("Type name is required");
  await auditedCreate("contactType", (tx) => tx.contactType.create({
    data: { businessId: business.id, name, color: str(formData, "color") || "#0ea5e9" },
  }));
  revalidatePath("/settings/contact-types");
  revalidatePath("/contacts");
}

export async function updateContactType(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("contactType", id);
  const name = str(formData, "name");
  if (!name) throw new Error("Type name is required");
  await audited("contactType", id, (tx) => tx.contactType.update({
    where: { id },
    data: { name, color: str(formData, "color") || "#0ea5e9" },
  }));
  revalidatePath("/settings/contact-types");
  revalidatePath("/contacts");
}

export async function deleteContactType(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("contactType", id);
  // Contacts keep their data; typeId is nulled via SetNull.
  await audited("contactType", id, (tx) => tx.contactType.delete({ where: { id } }));
  revalidatePath("/settings/contact-types");
  revalidatePath("/contacts");
}

export async function deleteContact(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("contact", id);
  const invoiceCount = await prisma.invoice.count({ where: { customerId: id } });
  if (invoiceCount > 0)
    throw new Error("Contact has invoices and cannot be deleted");
  if ((await prisma.bill.count({ where: { vendorId: id } })) > 0)
    throw new Error("Contact has bills and cannot be deleted");
  // Journal/recurring lines keep their amounts; contactId is nulled via SetNull.
  await audited("contact", id, (tx) => tx.contact.delete({ where: { id } }));
  revalidatePath("/contacts");
}

// ------------------------------------------------------------------ invoices

export type InvoiceItemInput = {
  accountId: string;
  classId?: string;
  description: string;
  quantity: number;
  unitPrice: number; // cents
};

export type InvoiceInput = {
  customerId?: string;
  newCustomerName?: string;
  issueDate: string;
  dueDate: string;
  notes?: string;
  items: InvoiceItemInput[];
};

export async function createInvoice(input: InvoiceInput): Promise<{ error?: string; id?: string }> {
  const business = await requireEditableBusiness();
  const items = input.items.filter((i) => i.accountId && i.quantity > 0 && i.unitPrice > 0);
  if (items.length === 0) return { error: "An invoice needs at least one line item" };

  await checkReferences(business.id, {
    contact: [input.customerId],
    account: items.map((i) => i.accountId),
    class: items.map((i) => i.classId),
  });

  let customerId = input.customerId;
  const newCustomer = input.newCustomerName?.trim();
  if (!customerId && newCustomer) {
    const customerType = await prisma.contactType.findFirst({
      where: { businessId: business.id, name: "Customer" },
    });
    const customer = await auditedCreate("contact", (tx) => tx.contact.create({
      data: {
        businessId: business.id,
        typeId: customerType?.id ?? null,
        name: newCustomer,
      },
    }));
    customerId = customer.id;
  }
  if (!customerId) return { error: "Choose or create a customer" };

  const count = await prisma.invoice.count({ where: { businessId: business.id } });
  const number = `INV-${String(count + 1).padStart(4, "0")}`;
  const total = items.reduce((s, i) => s + Math.round(i.quantity * i.unitPrice), 0);
  const invoice = await auditedCreate("invoice", (tx) => tx.invoice.create({
    data: {
      businessId: business.id,
      customerId,
      number,
      issueDate: parseDate(input.issueDate),
      dueDate: parseDate(input.dueDate),
      notes: input.notes?.trim() || null,
      total,
      items: {
        create: items.map((i) => ({
          accountId: i.accountId,
          classId: i.classId || undefined,
          description: i.description,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          amount: Math.round(i.quantity * i.unitPrice),
        })),
      },
    },
  }));
  revalidatePath("/invoices");
  return { id: invoice.id };
}

async function getReceivableAccount(businessId: string) {
  const existing = await prisma.account.findFirst({
    where: { businessId, type: "ASSET", name: "Accounts Receivable" },
  });
  if (existing) return existing;
  return auditedCreate("account", (tx) => tx.account.create({
    data: { businessId, name: "Accounts Receivable", type: "ASSET", code: "1100" },
  }));
}

/** Mark a draft invoice as sent and post the receivable to the ledger. */
export async function sendInvoice(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("invoice", id);
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id },
    include: { items: true, customer: true },
  });
  if (invoice.status !== "DRAFT") throw new Error("Only draft invoices can be sent");
  await assertUnlocked(invoice.businessId, [invoice.issueDate]);
  const receivable = await getReceivableAccount(invoice.businessId);
  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        businessId: invoice.businessId,
        date: invoice.issueDate,
        memo: `Invoice ${invoice.number} — ${invoice.customer.name}`,
        reference: invoice.number,
        invoiceId: invoice.id,
        lines: {
          create: [
            { accountId: receivable.id, contactId: invoice.customerId, debit: invoice.total, credit: 0 },
            ...invoice.items.map((item) => ({
              accountId: item.accountId,
              classId: item.classId,
              contactId: invoice.customerId,
              description: item.description,
              debit: 0,
              credit: item.amount,
            })),
          ],
        },
      },
    });
    await recordEntryAudit(tx, "CREATED", entry.id);
    await auditedIn(tx, "invoice", id, () => tx.invoice.update({ where: { id }, data: { status: "SENT" } }));
  });
  revalidatePath(`/invoices/${id}`);
  revalidatePath("/invoices");
}

export async function recordInvoicePayment(
  invoiceId: string,
  input: { date: string; accountId: string; amount: number }
): Promise<{ error?: string }> {
  const businessId = await requireEditRecord("invoice", invoiceId);
  await checkReferences(businessId, { account: [input.accountId] });
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    include: { customer: true },
  });
  if (invoice.status !== "SENT") return { error: "Send the invoice before recording payments" };
  if (input.amount <= 0) return { error: "Payment amount must be positive" };
  const locked = await lockError(invoice.businessId, [parseDate(input.date)]);
  if (locked) return { error: locked };
  const receivable = await getReceivableAccount(invoice.businessId);
  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        businessId: invoice.businessId,
        date: parseDate(input.date),
        memo: `Payment — Invoice ${invoice.number} (${invoice.customer.name})`,
        reference: invoice.number,
        invoiceId: invoice.id,
        lines: {
          create: [
            { accountId: input.accountId, contactId: invoice.customerId, debit: input.amount, credit: 0 },
            { accountId: receivable.id, contactId: invoice.customerId, debit: 0, credit: input.amount },
          ],
        },
      },
    });
    await recordEntryAudit(tx, "CREATED", entry.id);
    const paid = await invoicePaidAmount(tx, invoiceId, receivable.id);
    if (paid >= invoice.total) await tx.invoice.update({ where: { id: invoiceId }, data: { status: "PAID" } });
  });
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  return {};
}

async function invoicePaidAmount(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  receivableId: string
): Promise<number> {
  const result = await tx.journalLine.aggregate({
    where: { accountId: receivableId, entry: { invoiceId, status: "POSTED" } },
    _sum: { credit: true },
  });
  return result._sum.credit ?? 0;
}

/** Refuse to void/delete a document whose posted entries sit in a closed period. */
async function assertEntriesUnlocked(where: Prisma.JournalEntryWhereInput) {
  const entries = await prisma.journalEntry.findMany({
    where: { ...where, status: "POSTED" },
    select: { businessId: true, date: true },
  });
  if (entries.length > 0) await assertUnlocked(entries[0].businessId, entries.map((e) => e.date));
}

export async function voidInvoice(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("invoice", id);
  await assertEntriesUnlocked({ invoiceId: id });
  await audited("invoice", id, async (tx) => {
    const entries = await tx.journalEntry.findMany({ where: { invoiceId: id, status: "POSTED" }, select: { id: true } });
    for (const entry of entries) {
      await tx.journalEntry.update({ where: { id: entry.id }, data: { status: "VOID" } });
      await recordEntryAudit(tx, "VOIDED", entry.id);
    }
    await tx.invoice.update({ where: { id }, data: { status: "VOID" } });
  });
  revalidatePath(`/invoices/${id}`);
  revalidatePath("/invoices");
}

export async function deleteInvoice(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("invoice", id);
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id } });
  if (invoice.status !== "DRAFT" && invoice.status !== "VOID")
    throw new Error("Only draft or void invoices can be deleted");
  await assertEntriesUnlocked({ invoiceId: id });
  await audited("invoice", id, async (tx) => {
    const entries = await tx.journalEntry.findMany({ where: { invoiceId: id }, select: { id: true } });
    for (const entry of entries) {
      await recordEntryAudit(tx, "DELETED", entry.id);
      await tx.journalEntry.delete({ where: { id: entry.id } });
    }
    await tx.invoice.delete({ where: { id } });
  });
  revalidatePath("/invoices");
  redirect("/invoices");
}

// ----------------------------------------------------------------- recurring

export type RecurringInput = {
  name: string;
  memo?: string;
  frequency: string;
  interval: number;
  startDate: string;
  endDate?: string;
  autoPost: boolean;
  lines: EntryLineInput[];
};

export async function createRecurring(input: RecurringInput): Promise<{ error?: string }> {
  const business = await requireEditableBusiness();
  if (!input.name.trim()) return { error: "Name is required" };
  const lines = input.lines
    .filter((l) => l.accountId && (l.debit !== 0 || l.credit !== 0))
    .map((l) => ({ ...l, classId: l.classId || undefined, contactId: l.contactId || undefined }));
  if (lines.length < 2) return { error: "A recurring transaction needs at least two non-zero lines" };
  await checkReferences(business.id, lineReferences(lines));
  const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
  if (totalDebit !== totalCredit) return { error: "Recurring transaction is out of balance" };
  await auditedCreate("recurring", (tx) => tx.recurringTransaction.create({
    data: {
      businessId: business.id,
      name: input.name.trim(),
      memo: input.memo?.trim() || null,
      frequency: input.frequency,
      interval: Math.max(1, Math.round(input.interval)),
      nextRun: parseDate(input.startDate),
      endDate: input.endDate ? parseDate(input.endDate) : null,
      autoPost: input.autoPost,
      lines: { create: lines },
    },
  }));
  revalidatePath("/settings/recurring");
  return {};
}

export async function updateRecurring(
  id: string,
  input: RecurringInput
): Promise<{ error?: string }> {
  const businessId = await requireEditRecord("recurring", id);
  if (!input.name.trim()) return { error: "Name is required" };
  const lines = input.lines
    .filter((l) => l.accountId && (l.debit !== 0 || l.credit !== 0))
    .map((l) => ({ ...l, classId: l.classId || undefined, contactId: l.contactId || undefined }));
  if (lines.length < 2) return { error: "A recurring transaction needs at least two non-zero lines" };
  await checkReferences(businessId, lineReferences(lines));
  const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
  if (totalDebit !== totalCredit) return { error: "Recurring transaction is out of balance" };
  await audited("recurring", id, async (tx) => {
    await tx.recurringLine.deleteMany({ where: { recurringId: id } });
    await tx.recurringTransaction.update({
      where: { id },
      data: {
        name: input.name.trim(),
        memo: input.memo?.trim() || null,
        frequency: input.frequency,
        interval: Math.max(1, Math.round(input.interval)),
        nextRun: parseDate(input.startDate),
        endDate: input.endDate ? parseDate(input.endDate) : null,
        autoPost: input.autoPost,
        lines: { create: lines },
      },
    });
  });
  revalidatePath("/settings/recurring");
  return {};
}

export async function toggleRecurring(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("recurring", id);
  const recurring = await prisma.recurringTransaction.findUniqueOrThrow({ where: { id } });
  await audited("recurring", id, (tx) => tx.recurringTransaction.update({
    where: { id },
    data: { isActive: !recurring.isActive },
  }));
  revalidatePath("/settings/recurring");
}

export async function deleteRecurring(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("recurring", id);
  await audited("recurring", id, (tx) => tx.recurringTransaction.delete({ where: { id } }));
  revalidatePath("/settings/recurring");
}

/** Post the next occurrence immediately and advance the schedule. */
export async function postRecurringNow(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("recurring", id);
  const recurring = await prisma.recurringTransaction.findUniqueOrThrow({ where: { id } });
  await assertUnlocked(recurring.businessId, [recurring.nextRun]);
  const actor = await currentActor(prisma);
  await prisma.$transaction(async (tx) => {
    await postOccurrence(tx, id, recurring.nextRun, actor);
    await tx.recurringTransaction.update({
      where: { id },
      data: {
        nextRun: advanceDate(recurring.nextRun, recurring.frequency, recurring.interval),
        lastRun: new Date(),
      },
    });
  });
  revalidatePath("/settings/recurring");
  revalidatePath("/transactions");
}

export async function runAllDueRecurring() {
  const business = await requireEditableBusiness();
  await runDueRecurring(business.id, await currentActor(prisma));
  revalidatePath("/settings/recurring");
  revalidatePath("/transactions");
  revalidatePath("/");
}

// --------------------------------------------------------------------- loans

async function findOrCreateAccount(
  businessId: string,
  where: { name: string; type: string },
  extra: { code?: string; parentName?: string; taxLine?: string } = {}
) {
  const existing = await prisma.account.findFirst({
    where: { businessId, name: where.name, type: where.type },
  });
  if (existing) return existing;
  let parentId: string | null = null;
  if (extra.parentName) {
    const parent = await prisma.account.findFirst({
      where: { businessId, name: extra.parentName, type: where.type },
    });
    parentId = parent?.id ?? null;
  }
  return auditedCreate("account", (tx) => tx.account.create({
    data: {
      businessId,
      name: where.name,
      type: where.type,
      code: extra.code ?? null,
      taxLine: extra.taxLine ?? null,
      parentId,
    },
  }));
}

export async function createLoan(formData: FormData) {
  const business = await requireEditableBusiness();
  const name = str(formData, "name");
  if (!name) throw new Error("Loan name is required");
  await checkReferences(business.id, {
    account: ["liabilityAccountId", "interestAccountId", "paymentAccountId"].map((key) => str(formData, key)),
    contact: [str(formData, "lenderId")],
    loan: [str(formData, "replacesId")],
  });
  const principal = parseMoney(str(formData, "principal"));
  const annualRate = Number(str(formData, "annualRate") || 0);
  const termMonths = Math.round(Number(str(formData, "termMonths") || 0));
  if (principal <= 0 || termMonths <= 0 || annualRate < 0)
    throw new Error("Principal, rate, and term must be positive");
  const paymentOverride = str(formData, "payment");
  const payment = paymentOverride
    ? parseMoney(paymentOverride)
    : standardPayment(principal, annualRate, termMonths);

  let liabilityAccountId = str(formData, "liabilityAccountId");
  if (!liabilityAccountId) {
    const account = await findOrCreateAccount(
      business.id,
      { name: `Loan — ${name}`, type: "LIABILITY" },
      { parentName: "Loans Payable" }
    );
    liabilityAccountId = account.id;
  }
  let interestAccountId = str(formData, "interestAccountId");
  if (!interestAccountId) {
    const account = await findOrCreateAccount(
      business.id,
      { name: "Interest Expense", type: "EXPENSE" },
      { code: "6150", taxLine: "Interest (Line 16)" }
    );
    interestAccountId = account.id;
  }
  const paymentAccountId = str(formData, "paymentAccountId");
  if (!paymentAccountId) throw new Error("Choose the account payments come from");
  if (str(formData, "postDisbursement") === "on") {
    const locked = lockedDateError(business.lockDate, [parseDate(str(formData, "firstPaymentDate"))]);
    if (locked) throw new Error(locked);
  }

  const loan = await prisma.$transaction(async (tx) => {
    const loan = await tx.loan.create({
      data: {
        businessId: business.id,
        name,
        lenderId: str(formData, "lenderId") || null,
        principal,
        annualRate,
        termMonths,
        firstPaymentDate: parseDate(str(formData, "firstPaymentDate")),
        payment,
        liabilityAccountId,
        interestAccountId,
        paymentAccountId,
        notes: str(formData, "notes") || null,
        replacesId: str(formData, "replacesId") || null,
      },
    });

    await recordCreated(tx, "loan", loan.id);

    // If this loan supersedes another (e.g. a balloon refinanced into new terms),
    // close the old one so it stops expecting payments — history is preserved.
    const replacesId = str(formData, "replacesId");
    if (replacesId) {
      await auditedIn(tx, "loan", replacesId, () =>
        tx.loan.update({
          where: { id: replacesId },
          data: {
            status: "CLOSED",
            closedAt: new Date(),
            closureNote: `Refinanced/replaced by "${name}".`,
          },
        })
      );
    }

    // Optionally post the loan funds arriving (new borrowing, not an existing loan).
    if (str(formData, "postDisbursement") === "on") {
      const entry = await tx.journalEntry.create({
        data: {
          businessId: business.id,
          date: parseDate(str(formData, "firstPaymentDate")),
          memo: `Loan disbursement — ${name}`,
          lines: {
            create: [
              { accountId: paymentAccountId, contactId: loan.lenderId, debit: principal, credit: 0 },
              { accountId: liabilityAccountId, contactId: loan.lenderId, debit: 0, credit: principal },
            ],
          },
        },
      });
      await recordEntryAudit(tx, "CREATED", entry.id);
    }
    return loan;
  });

  revalidatePath("/loans");
  redirect(`/loans/${loan.id}`);
}

export async function deleteLoan(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("loan", id);
  // Posted payment entries stay in the ledger (LoanPayment rows cascade away).
  await audited("loan", id, (tx) => tx.loan.delete({ where: { id } }));
  revalidatePath("/loans");
  redirect("/loans");
}

/** Close (satisfy/retire) a loan — keeps its history but stops payment tracking. */
export async function closeLoan(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("loan", id);
  await audited("loan", id, (tx) => tx.loan.update({
    where: { id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      closureNote: str(formData, "closureNote") || null,
    },
  }));
  revalidatePath("/loans");
  revalidatePath(`/loans/${id}`);
}

export async function reopenLoan(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("loan", id);
  await audited("loan", id, (tx) => tx.loan.update({
    where: { id },
    data: { status: "ACTIVE", closedAt: null, closureNote: null },
  }));
  revalidatePath("/loans");
  revalidatePath(`/loans/${id}`);
}

export async function recordLoanPayment(
  loanId: string,
  input: { date: string; extra: number; principalOnly: boolean }
): Promise<{ error?: string }> {
  await requireEditRecord("loan", loanId);
  const loan = await prisma.loan.findUniqueOrThrow({
    where: { id: loanId },
    include: { payments: { include: { entry: { include: { lines: true } } } } },
  });
  // Balance from the ledger entries, the same source the loan page shows.
  const balance = outstandingBalance(loan, loan.payments);
  if (balance <= 0) return { error: "This loan is already paid off" };
  if (input.extra < 0) return { error: "Extra principal cannot be negative" };
  const locked = await lockError(loan.businessId, [parseDate(input.date)]);
  if (locked) return { error: locked };

  let interest = 0;
  let scheduledPrincipal = 0;
  let extra = 0;
  if (input.principalOnly) {
    if (input.extra <= 0) return { error: "Enter the principal amount to apply" };
    extra = Math.min(input.extra, balance);
  } else {
    interest = Math.round(balance * monthlyRate(loan.annualRate));
    scheduledPrincipal = Math.min(Math.max(loan.payment - interest, 0), balance);
    if (scheduledPrincipal <= 0 && interest >= loan.payment)
      return { error: "Payment does not cover interest — check the rate and payment" };
    extra = Math.min(input.extra, balance - scheduledPrincipal);
  }
  const principal = scheduledPrincipal + extra;
  const total = principal + interest;

  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        businessId: loan.businessId,
        date: parseDate(input.date),
        memo: input.principalOnly
          ? `Extra principal — ${loan.name}`
          : `Loan payment — ${loan.name}`,
        lines: {
          create: [
            { accountId: loan.liabilityAccountId, contactId: loan.lenderId, debit: principal, credit: 0 },
            ...(interest > 0
              ? [{ accountId: loan.interestAccountId, contactId: loan.lenderId, debit: interest, credit: 0 }]
              : []),
            { accountId: loan.paymentAccountId, contactId: loan.lenderId, debit: 0, credit: total },
          ],
        },
      },
    });
    await recordEntryAudit(tx, "CREATED", entry.id);
    await tx.loanPayment.create({
      data: { loanId, date: parseDate(input.date), interest, principal, extra, entryId: entry.id },
    });
  });
  revalidatePath(`/loans/${loanId}`);
  revalidatePath("/loans");
  revalidatePath("/transactions");
  revalidatePath("/");
  return {};
}

export async function deleteLoanPayment(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("loanPayment", id);
  const payment = await prisma.loanPayment.findUniqueOrThrow({ where: { id } });
  if (payment.entryId) await assertNotReconciled(payment.entryId);
  await audited("loanPayment", id, async (tx) => {
    await tx.loanPayment.delete({ where: { id } });
    if (payment.entryId) {
      await recordEntryAudit(tx, "DELETED", payment.entryId);
      await tx.journalEntry.delete({ where: { id: payment.entryId } });
    }
  });
  revalidatePath(`/loans/${payment.loanId}`);
  revalidatePath("/loans");
  revalidatePath("/transactions");
}

// --------------------------------------------------------------------- bills

export type BillItemInput = {
  accountId: string;
  classId?: string;
  description: string;
  amount: number; // cents
};

export type BillInput = {
  vendorId?: string;
  newVendorName?: string;
  number?: string;
  billDate: string;
  dueDate: string;
  notes?: string;
  items: BillItemInput[];
};

async function getPayableAccount(businessId: string) {
  const existing = await prisma.account.findFirst({
    where: { businessId, type: "LIABILITY", name: "Accounts Payable" },
  });
  if (existing) return existing;
  return auditedCreate("account", (tx) => tx.account.create({
    data: { businessId, name: "Accounts Payable", type: "LIABILITY", code: "2000" },
  }));
}

/** What has been paid against a bill: debits to Accounts Payable on its posted entries. */
async function billPaidAmount(billId: string, payableId: string): Promise<number> {
  const result = await prisma.journalLine.aggregate({
    where: { accountId: payableId, entry: { billId, status: "POSTED" } },
    _sum: { debit: true },
  });
  return result._sum.debit ?? 0;
}

type BillDraft = {
  billDate: Date;
  dueDate: Date;
  number: string | null;
  notes: string | null;
  total: number;
  payableId: string;
  items: { accountId: string; classId?: string; description: string; amount: number }[];
};

/** Validate a bill's dates and lines. Shared by entering and editing a bill. */
async function draftBill(
  business: { id: string; lockDate: Date | null },
  input: BillInput
): Promise<BillDraft | { error: string }> {
  const items = input.items.filter((i) => i.accountId && i.amount !== 0);
  if (items.length === 0) return { error: "A bill needs at least one line with an account and an amount" };
  if (items.some((i) => !Number.isSafeInteger(i.amount) || i.amount < 0)) return { error: "Line amounts must be positive" };
  if (!ISO_DATE.test(input.billDate) || !ISO_DATE.test(input.dueDate)) return { error: "Enter the bill date and due date" };
  const billDate = parseDate(input.billDate);
  const dueDate = parseDate(input.dueDate);
  if (dueDate < billDate) return { error: "The due date can't be before the bill date" };
  const locked = lockedDateError(business.lockDate, [billDate]);
  if (locked) return { error: locked };
  await checkReferences(business.id, { class: items.map((i) => i.classId) });
  const accounts = await prisma.account.findMany({
    where: { businessId: business.id, isArchived: false },
    select: { id: true },
  });
  const validIds = new Set(accounts.map((a) => a.id));
  if (items.some((i) => !validIds.has(i.accountId))) return { error: "Choose an account for every line" };
  const payable = await getPayableAccount(business.id);
  if (items.some((i) => i.accountId === payable.id)) return { error: "A bill line can't post to Accounts Payable" };
  return {
    billDate,
    dueDate,
    number: input.number?.trim() || null,
    notes: input.notes?.trim() || null,
    total: items.reduce((s, i) => s + i.amount, 0),
    payableId: payable.id,
    items: items.map((i) => ({
      accountId: i.accountId,
      classId: i.classId || undefined,
      description: i.description.trim(),
      amount: i.amount,
    })),
  };
}

/** The ledger lines a bill posts: each line debited, the total credited to Accounts Payable. */
function billEntryLines(draft: BillDraft, vendorId: string) {
  return [
    ...draft.items.map((i) => ({
      accountId: i.accountId,
      classId: i.classId,
      contactId: vendorId,
      description: i.description || undefined,
      debit: i.amount,
      credit: 0,
    })),
    { accountId: draft.payableId, contactId: vendorId, debit: 0, credit: draft.total },
  ];
}

const billMemo = (number: string | null, vendorName: string) => `Bill${number ? ` ${number}` : ""} — ${vendorName}`;

/**
 * Enter a vendor bill. It posts straight away: each line is debited to its
 * expense account and the total is credited to Accounts Payable, dated the
 * bill date — so the expense lands in the period it belongs to, paid or not.
 */
export async function createBill(input: BillInput): Promise<{ error?: string; id?: string }> {
  const business = await requireEditableBusiness();
  const draft = await draftBill(business, input);
  if ("error" in draft) return { error: draft.error };

  const newVendor = input.newVendorName?.trim();
  let vendorId = input.vendorId;
  if (vendorId) {
    const vendor = await prisma.contact.findFirst({ where: { id: vendorId, businessId: business.id } });
    if (!vendor) return { error: "Vendor not found" };
  } else if (newVendor) {
    const vendorType = await prisma.contactType.findFirst({ where: { businessId: business.id, name: "Vendor" } });
    const vendor = await auditedCreate("contact", (tx) => tx.contact.create({
      data: { businessId: business.id, typeId: vendorType?.id ?? null, name: newVendor },
    }));
    vendorId = vendor.id;
  }
  if (!vendorId) return { error: "Choose or create a vendor" };
  const vendor = await prisma.contact.findUniqueOrThrow({ where: { id: vendorId } });

  const lines = billEntryLines(draft, vendor.id);
  const balanceError = checkBalanced(lines);
  if (balanceError) return { error: balanceError };

  const bill = await prisma.$transaction(async (tx) => {
    const created = await tx.bill.create({
      data: {
        businessId: business.id,
        vendorId: vendor.id,
        number: draft.number,
        billDate: draft.billDate,
        dueDate: draft.dueDate,
        notes: draft.notes,
        total: draft.total,
        items: { create: draft.items },
      },
    });
    const entry = await tx.journalEntry.create({
      data: {
        businessId: business.id,
        date: draft.billDate,
        memo: billMemo(draft.number, vendor.name),
        reference: draft.number,
        billId: created.id,
        lines: { create: lines },
      },
      include: ENTRY_AUDIT_INCLUDE,
    });
    await recordCreated(tx, "bill", created.id);
    await recordEntryAudit(tx, "CREATED", entry);
    return created;
  });
  revalidatePath("/bills");
  revalidatePath("/transactions");
  revalidatePath("/");
  return { id: bill.id };
}

/**
 * Correct an open bill: its dates, number, notes and lines. The bill's own
 * ledger entry is rewritten to match (and audited); payments are left alone,
 * so the new total can't drop below what has already been paid. The vendor
 * can't be changed — void the bill and enter it again for that.
 */
export async function updateBill(billId: string, input: BillInput): Promise<{ error?: string; id?: string }> {
  const business = await requireEditableBusiness();
  const bill = await prisma.bill.findFirst({
    where: { id: billId, businessId: business.id },
    include: { vendor: true },
  });
  if (!bill) return { error: "Bill not found" };
  if (bill.status !== "OPEN") return { error: "Only an open bill can be edited" };
  const draft = await draftBill(business, input);
  if ("error" in draft) return { error: draft.error };

  // The bill's own entry is the one that credits Accounts Payable.
  const entry = await prisma.journalEntry.findFirst({
    where: { billId, status: "POSTED", lines: { some: { accountId: draft.payableId, credit: { gt: 0 } } } },
    include: { lines: true },
  });
  if (!entry) return { error: "This bill's ledger entry is missing — void it and enter it again" };
  if (entry.lines.some((l) => l.cleared === "RECONCILED")) return { error: RECONCILED_EDIT_MESSAGE };
  const locked = lockedDateError(business.lockDate, [entry.date]);
  if (locked) return { error: locked };
  const paid = await billPaidAmount(billId, draft.payableId);
  if (draft.total < paid) return { error: "The total can't be less than what has already been paid on this bill" };

  const lines = billEntryLines(draft, bill.vendorId);
  const balanceError = checkBalanced(lines);
  if (balanceError) return { error: balanceError };

  await prisma.$transaction(async (tx) => {
    await tx.billItem.deleteMany({ where: { billId } });
    await auditedIn(tx, "bill", billId, () =>
      tx.bill.update({
        where: { id: billId },
        data: {
          number: draft.number,
          billDate: draft.billDate,
          dueDate: draft.dueDate,
          notes: draft.notes,
          total: draft.total,
          status: paid > 0 && paid >= draft.total ? "PAID" : "OPEN",
          items: { create: draft.items },
        },
      })
    );
    await tx.journalLine.deleteMany({ where: { entryId: entry.id } });
    const updated = await tx.journalEntry.update({
      where: { id: entry.id },
      data: {
        date: draft.billDate,
        memo: billMemo(draft.number, bill.vendor.name),
        reference: draft.number,
        lines: { create: lines },
      },
      include: ENTRY_AUDIT_INCLUDE,
    });
    await recordEntryAudit(tx, "UPDATED", updated);
  });
  revalidatePath(`/bills/${billId}`);
  revalidatePath("/bills");
  revalidatePath("/transactions");
  revalidatePath("/");
  return { id: billId };
}

/** Pay all or part of a bill from a bank (or card) account. */
export async function recordBillPayment(
  billId: string,
  input: { date: string; accountId: string; amount: number }
): Promise<{ error?: string }> {
  const business = await requireEditableBusiness();
  const bill = await prisma.bill.findFirst({
    where: { id: billId, businessId: business.id },
    include: { vendor: true },
  });
  if (!bill) return { error: "Bill not found" };
  if (bill.status !== "OPEN") return { error: "Only an open bill can be paid" };
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) return { error: "Payment amount must be positive" };
  if (!ISO_DATE.test(input.date)) return { error: "Enter the payment date" };
  const date = parseDate(input.date);
  const locked = lockedDateError(business.lockDate, [date]);
  if (locked) return { error: locked };
  const payable = await getPayableAccount(business.id);
  const from = await prisma.account.findFirst({
    where: { id: input.accountId, businessId: business.id, isArchived: false },
  });
  if (!from || from.id === payable.id) return { error: "Choose the account the payment comes from" };
  const balance = bill.total - (await billPaidAmount(bill.id, payable.id));
  if (input.amount > balance) return { error: "That is more than the balance due on this bill" };

  const lines = [
    { accountId: payable.id, contactId: bill.vendorId, debit: input.amount, credit: 0 },
    { accountId: from.id, contactId: bill.vendorId, debit: 0, credit: input.amount },
  ];
  const balanceError = checkBalanced(lines);
  if (balanceError) return { error: balanceError };
  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.create({
      data: {
        businessId: business.id,
        date,
        memo: `Bill payment${bill.number ? ` ${bill.number}` : ""} — ${bill.vendor.name}`,
        reference: bill.number,
        billId: bill.id,
        lines: { create: lines },
      },
      include: ENTRY_AUDIT_INCLUDE,
    });
    await recordEntryAudit(tx, "CREATED", entry);
    if (input.amount >= balance) await tx.bill.update({ where: { id: bill.id }, data: { status: "PAID" } });
  });
  revalidatePath(`/bills/${billId}`);
  revalidatePath("/bills");
  revalidatePath("/transactions");
  revalidatePath("/");
  return {};
}

/** Void a bill: its ledger entries (the bill and any payments) are voided too. */
export async function voidBill(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  const bill = await prisma.bill.findFirst({ where: { id, businessId: business.id } });
  if (!bill) throw new Error("Bill not found");
  const reconciled = await prisma.journalLine.count({
    where: { cleared: "RECONCILED", entry: { billId: id, status: "POSTED" } },
  });
  if (reconciled > 0) throw new Error(RECONCILED_EDIT_MESSAGE);
  await assertEntriesUnlocked({ billId: id });
  await audited("bill", id, async (tx) => {
    const entries = await tx.journalEntry.findMany({ where: { billId: id, status: "POSTED" }, select: { id: true } });
    for (const { id: entryId } of entries) {
      const voided = await tx.journalEntry.update({
        where: { id: entryId },
        data: { status: "VOID" },
        include: ENTRY_AUDIT_INCLUDE,
      });
      await recordEntryAudit(tx, "VOIDED", voided);
    }
    await tx.bill.update({ where: { id }, data: { status: "VOID" } });
  });
  revalidatePath(`/bills/${id}`);
  revalidatePath("/bills");
  revalidatePath("/transactions");
  revalidatePath("/");
}

/** Remove a voided bill and its (already voided) ledger entries. */
export async function deleteBill(formData: FormData) {
  const business = await requireEditableBusiness();
  const id = str(formData, "id");
  const bill = await prisma.bill.findFirst({ where: { id, businessId: business.id } });
  if (!bill) throw new Error("Bill not found");
  if (bill.status !== "VOID") throw new Error("Void the bill before deleting it");
  await audited("bill", id, async (tx) => {
    const entries = await tx.journalEntry.findMany({ where: { billId: id }, include: ENTRY_AUDIT_INCLUDE });
    for (const entry of entries) {
      await tx.journalEntry.delete({ where: { id: entry.id } });
      await recordEntryAudit(tx, "DELETED", entry);
    }
    await tx.bill.delete({ where: { id } });
  });
  revalidatePath("/bills");
  revalidatePath("/transactions");
  redirect("/bills");
}

// -------------------------------------------------------------------- budgets

/**
 * Replace a year's budget. `cells` holds one amount (cents) per account and
 * month; zero or missing cells mean no budget for that month.
 */
export async function saveBudget(input: {
  year: number;
  cells: { accountId: string; month: number; amount: number }[];
}): Promise<{ error?: string; saved?: number }> {
  const business = await requireEditableBusiness();
  const year = Math.round(Number(input.year));
  if (!Number.isInteger(year) || year < 1990 || year > 2200) return { error: "Invalid year" };
  const accounts = await prisma.account.findMany({
    where: { businessId: business.id, type: { in: ["INCOME", "EXPENSE"] } },
    select: { id: true },
  });
  const validIds = new Set(accounts.map((a) => a.id));
  const seen = new Set<string>();
  const cells: { accountId: string; month: number; amount: number }[] = [];
  for (const cell of input.cells ?? []) {
    if (!validIds.has(cell.accountId)) return { error: "Budgets are for income and expense accounts" };
    if (!Number.isInteger(cell.month) || cell.month < 1 || cell.month > 12) return { error: "Invalid month" };
    if (!Number.isSafeInteger(cell.amount) || cell.amount < 0) return { error: "Budget amounts must be zero or more" };
    const key = `${cell.accountId}:${cell.month}`;
    if (seen.has(key)) return { error: "Duplicate budget cell" };
    seen.add(key);
    if (cell.amount > 0) cells.push(cell);
  }
  await audited("budget", `${business.id}:${year}`, async (tx) => {
    await tx.budget.deleteMany({ where: { businessId: business.id, year } });
    await tx.budget.createMany({
      data: cells.map((c) => ({ businessId: business.id, accountId: c.accountId, year, month: c.month, amount: c.amount })),
    });
  });
  revalidatePath("/settings/budget");
  revalidatePath("/reports/budget-vs-actual");
  return { saved: cells.length };
}

// ------------------------------------------------------------- reconciliation

/** Log bank lines being ticked or unticked, as one event. */
async function recordChecked(
  tx: Prisma.TransactionClient,
  businessId: string,
  accountId: string,
  checked: number,
  unchecked: number
) {
  const account = await tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { name: true } });
  await recordNote(tx, {
    businessId,
    subject: "Reconciliation",
    memo: account.name,
    changes: [
      ...(checked ? [{ label: "Transactions checked off", from: "", to: String(checked) }] : []),
      ...(unchecked ? [{ label: "Transactions unchecked", from: "", to: String(unchecked) }] : []),
    ],
  });
}

/** Persist cleared checkmarks without finishing the reconciliation. */
export async function saveReconcileProgress(
  clearedLineIds: string[],
  unclearedLineIds: string[]
): Promise<{ error?: string }> {
  const business = await requireEditableBusiness();
  await checkReferences(business.id, { line: [...clearedLineIds, ...unclearedLineIds] });
  await prisma.$transaction(async (tx) => {
    const checked = await tx.journalLine.updateMany({
      where: { id: { in: clearedLineIds }, cleared: "NONE" },
      data: { cleared: "CLEARED" },
    });
    const unchecked = await tx.journalLine.updateMany({
      where: { id: { in: unclearedLineIds }, cleared: "CLEARED" },
      data: { cleared: "NONE" },
    });
    if (checked.count + unchecked.count === 0) return;
    const line = await tx.journalLine.findFirstOrThrow({
      where: { id: { in: [...clearedLineIds, ...unclearedLineIds] } },
      select: { accountId: true },
    });
    await recordChecked(tx, business.id, line.accountId, checked.count, unchecked.count);
  });
  revalidatePath("/reconcile");
  revalidatePath("/transactions");
  return {};
}

export async function finishReconciliation(input: {
  accountId: string;
  statementDate: string;
  endingBalance: number; // cents, signed by the account's normal balance
  clearedLineIds: string[];
  unclearedLineIds: string[];
}): Promise<{ error?: string }> {
  const business = await requireEditableBusiness();
  await checkReferences(business.id, {
    account: [input.accountId],
    line: [...input.clearedLineIds, ...input.unclearedLineIds],
  });
  const account = await prisma.account.findUniqueOrThrow({ where: { id: input.accountId } });
  const { signedBalance } = await import("./types");

  const reconciled = await prisma.journalLine.aggregate({
    where: { accountId: input.accountId, cleared: "RECONCILED", entry: { status: "POSTED" } },
    _sum: { debit: true, credit: true },
  });
  const beginning = signedBalance(
    account.type,
    reconciled._sum.debit ?? 0,
    reconciled._sum.credit ?? 0
  );
  const clearing = await prisma.journalLine.aggregate({
    where: { id: { in: input.clearedLineIds } },
    _sum: { debit: true, credit: true },
  });
  const clearedSum = signedBalance(account.type, clearing._sum.debit ?? 0, clearing._sum.credit ?? 0);
  if (beginning + clearedSum !== input.endingBalance) {
    return {
      error: `Difference is not zero: cleared balance is ${beginning + clearedSum} vs statement ${input.endingBalance}`,
    };
  }
  await auditedCreate("reconciliation", async (tx) => {
    const reconciliation = await tx.reconciliation.create({
      data: {
        businessId: business.id,
        accountId: input.accountId,
        statementDate: parseDate(input.statementDate),
        endingBalance: input.endingBalance,
      },
    });
    await tx.journalLine.updateMany({
      where: { id: { in: input.clearedLineIds } },
      data: { cleared: "RECONCILED", reconciliationId: reconciliation.id },
    });
    await tx.journalLine.updateMany({
      where: { id: { in: input.unclearedLineIds }, cleared: "CLEARED" },
      data: { cleared: "NONE" },
    });
    return reconciliation;
  });
  revalidatePath("/reconcile");
  revalidatePath("/transactions");
  return {};
}

/** Undo a finished reconciliation — its lines drop back to cleared. */
export async function undoReconciliation(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("reconciliation", id);
  await audited("reconciliation", id, async (tx) => {
    await tx.journalLine.updateMany({
      where: { reconciliationId: id },
      data: { cleared: "CLEARED", reconciliationId: null },
    });
    await tx.reconciliation.delete({ where: { id } });
  });
  revalidatePath("/reconcile");
  revalidatePath("/transactions");
}

// ----------------------------------------------------------------- documents

export async function deleteDocument(formData: FormData) {
  const id = str(formData, "id");
  await requireEditRecord("document", id);
  const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
  if (doc.storage === "local") {
    if (doc.localKey) {
      const { deleteLocalFile } = await import("./uploads");
      await deleteLocalFile(doc.localKey);
    }
  } else if (doc.driveFileId) {
    const { trashDriveFile } = await import("./google");
    await trashDriveFile(doc.driveFileId);
  }
  await audited("document", id, (tx) => tx.document.delete({ where: { id } }));
  revalidatePath("/documents");
}

export async function disconnectGoogle() {
  await requireOwner();
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.googleAuth.deleteMany({});
    if (count > 0) await recordOwnerEvent(tx, "Disconnected Google Drive");
  });
  revalidatePath("/documents");
}
