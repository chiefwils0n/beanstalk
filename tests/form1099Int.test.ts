import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildInterestByPayee, isInterestAccount, truncateTaxId } from "../src/lib/form1099Int";
import { FORM_1099_INT_TEMPLATE, fillForm1099Int, fillForm1099IntFields } from "../src/lib/form1099IntPdf";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("buildInterestByPayee", () => {
  const accounts = [
    { id: "int", code: "6350", name: "Mortgage Interest", type: "EXPENSE", taxLine: "Mortgage interest (Sch E Line 12)" },
    { id: "fin", code: "6080", name: "Bank Fees", type: "EXPENSE", taxLine: "Interest (Sch C Line 16b)" },
    { id: "rep", code: "6370", name: "Repairs", type: "EXPENSE", taxLine: "Repairs (Sch E Line 14)" },
    { id: "inc", code: "4015", name: "Interest Income", type: "INCOME", taxLine: null },
  ];
  const contacts = [
    { id: "lender", name: "Seller Finance LLC" },
    { id: "card", name: "Card Co" },
  ];
  const lines = [
    { accountId: "int", contactId: "lender", debit: 30000, credit: 0, date: d("2025-02-10"), memo: "Feb payment" },
    { accountId: "int", contactId: "lender", debit: 29900, credit: 0, date: d("2025-01-10"), memo: "Jan payment" },
    { accountId: "int", contactId: "lender", debit: 0, credit: 500, date: d("2025-03-01"), memo: "Correction" },
    { accountId: "fin", contactId: "card", debit: 1200, credit: 0, date: d("2025-04-01"), memo: "Card interest" },
    { accountId: "int", contactId: null, debit: 700, credit: 0, date: d("2025-05-01"), memo: "Untagged" },
    { accountId: "rep", contactId: "lender", debit: 99900, credit: 0, date: d("2025-05-01"), memo: "Not interest" },
    { accountId: "inc", contactId: "lender", debit: 0, credit: 4000, date: d("2025-05-01"), memo: "Interest earned" },
  ];
  const r = buildInterestByPayee({ accounts, lines, contacts });

  it("recognises interest expense accounts by name or tax line", () => {
    expect(accounts.filter(isInterestAccount).map((a) => a.id)).toEqual(["int", "fin"]);
  });

  it("totals interest per payee, net of corrections, with payments in date order", () => {
    expect(r.rows.map((p) => [p.contact.id, p.total, p.payments.length])).toEqual([
      ["lender", 59400, 3],
      ["card", 1200, 1],
    ]);
    expect(r.rows[0].payments.map((p) => p.memo)).toEqual(["Jan payment", "Feb payment", "Correction"]);
  });

  it("keeps untagged interest separate and foots", () => {
    expect(r.unassigned).toEqual({ total: 700, count: 1 });
    expect(r.total).toBe(59400 + 1200 + 700);
  });
});

describe("truncateTaxId", () => {
  it("keeps only the last four digits", () => {
    expect(truncateTaxId("12-3456789")).toBe("XX-XXX6789");
    expect(truncateTaxId("123-45-6789")).toBe("XXX-XX-6789");
  });
});

describe("fillForm1099Int", () => {
  const template = readFileSync(FORM_1099_INT_TEMPLATE);
  const data = {
    year: 2026,
    payer: { name: "Sample Payer LLC", address: "1 Main St", cityStateZip: "Springfield, SC 29000", phone: "555-0100", tin: "98-0000001" },
    recipient: { name: "Seller Finance LLC", address: "2 Oak Ave", cityStateZip: "Birmingham, AL 35000", tin: "XX-XXX6789" },
    interest: 312204,
  };

  it("writes every value onto Copy B, Copy 2 and Copy 1, and leaves Copy A blank", async () => {
    const { doc, written } = await fillForm1099IntFields(template, data);
    expect(Object.keys(written).sort()).toEqual(["1", "2", "B"]);
    for (const copy of Object.values(written)) {
      expect(copy.box1).toBe("3122.04");
      expect(copy.year).toBe("2026");
      expect(copy.payer).toBe("Sample Payer LLC\n1 Main St\nSpringfield, SC 29000\n555-0100");
      expect(copy.payerTin).toBe("98-0000001");
      expect(copy.recipientTin).toBe("XX-XXX6789");
      expect(copy.recipientName).toBe("Seller Finance LLC");
      expect(copy.recipientCity).toBe("Birmingham, AL 35000");
    }
    const copyA = doc.getForm().getFields().filter((f) => f.getName().includes(".CopyA[0]."));
    const filledOnA = copyA.filter((f) => "getText" in f && (f as { getText(): string | undefined }).getText());
    expect(copyA.length).toBeGreaterThan(0);
    expect(filledOnA).toEqual([]);
  });

  it("produces a four-page, non-editable PDF", async () => {
    const out = await PDFDocument.load(await fillForm1099Int(template, data));
    expect(out.getPageCount()).toBe(4);
    expect(out.getForm().getFields()).toEqual([]);
    expect(out.getTitle()).toBe("Form 1099-INT 2026 - Seller Finance LLC");
  });
});
