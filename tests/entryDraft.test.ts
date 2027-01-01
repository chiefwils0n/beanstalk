import { describe, expect, it } from "vitest";
import { duplicateDraft, entryDraft } from "../src/lib/entryDraft";

const entry = {
  date: new Date("2026-12-10T00:00:00Z"),
  memo: "Property Management Fee",
  reference: "1042",
  tags: [{ tagId: "t1" }],
  lines: [
    { accountId: "fees", classId: "c1", contactId: "p1", description: "December", debit: 9500, credit: 0 },
    { accountId: "bank", classId: null, contactId: null, description: null, debit: 0, credit: 9500 },
  ],
};

describe("entryDraft", () => {
  it("loads a saved entry into form fields", () => {
    expect(entryDraft(entry)).toEqual({
      date: "2026-12-10",
      memo: "Property Management Fee",
      reference: "1042",
      tagIds: ["t1"],
      lines: [
        { accountId: "fees", classId: "c1", contactId: "p1", description: "December", debit: "95.00", credit: "" },
        { accountId: "bank", classId: "", contactId: "", description: "", debit: "", credit: "95.00" },
      ],
    });
  });
});

describe("duplicateDraft", () => {
  it("copies everything except the date and reference", () => {
    const copy = duplicateDraft(entry, new Date("2027-01-01T00:00:00Z"));
    expect(copy).toEqual({ ...entryDraft(entry), date: "2027-01-01", reference: "" });
  });
});
