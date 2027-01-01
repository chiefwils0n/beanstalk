import { toDateInput } from "./money";

type SavedEntry = {
  date: Date;
  memo: string;
  reference: string | null;
  tags: { tagId: string }[];
  lines: {
    accountId: string;
    classId: string | null;
    contactId: string | null;
    description: string | null;
    debit: number;
    credit: number;
  }[];
};

const dollars = (cents: number) => (cents ? (cents / 100).toFixed(2) : "");

/** A saved entry in the shape EntryForm edits. */
export function entryDraft(entry: SavedEntry) {
  return {
    date: toDateInput(entry.date),
    memo: entry.memo,
    reference: entry.reference ?? "",
    tagIds: entry.tags.map((t) => t.tagId),
    lines: entry.lines.map((line) => ({
      accountId: line.accountId,
      classId: line.classId ?? "",
      contactId: line.contactId ?? "",
      description: line.description ?? "",
      debit: dollars(line.debit),
      credit: dollars(line.credit),
    })),
  };
}

/**
 * Starting point for a copy of an entry: same memo, tags and lines, but dated
 * `today` and with no reference, since check and invoice numbers are one-offs.
 */
export function duplicateDraft(entry: SavedEntry, today: Date) {
  return { ...entryDraft(entry), date: toDateInput(today), reference: "" };
}
