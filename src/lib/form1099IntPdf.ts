import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, PDFTextField } from "pdf-lib";

/** The blank form this module fills (see forms/README.md for its revision and source). */
export const FORM_1099_INT_TEMPLATE = path.join(process.cwd(), "forms", "f1099int.pdf");
export const FORM_1099_INT_REVISION = "Rev. January 2024";

export type Form1099IntData = {
  year: number;
  payer: { name: string; address: string; cityStateZip: string; phone: string; tin: string };
  recipient: { name: string; address: string; cityStateZip: string; tin: string };
  /** Box 1, interest income, in cents. */
  interest: number;
  accountNumber?: string;
};

// The four copies in the template share one layout, so each value is located
// by where its field sits on the page (points from the bottom-left corner)
// rather than by the IRS's generated field names.
const FIELD_AT: Record<string, [x: number, y: number]> = {
  year: [432, 687],
  payer: [52, 660],
  payerTin: [52, 612],
  recipientTin: [174, 612],
  recipientName: [52, 576],
  recipientStreet: [52, 540],
  recipientCity: [52, 504],
  account: [52, 432],
  box1: [302, 684],
};

/** Copy name in the template → zero-based page it sits on. Copy A is deliberately absent. */
const COPIES: { key: string; group: string; page: number }[] = [
  { key: "B", group: "CopyB[0]", page: 3 },
  { key: "2", group: "Copy2[0]", page: 5 },
  { key: "1", group: "Copy1[0]", page: 2 },
];
/** "Instructions for Recipient", printed after Copy B. */
const RECIPIENT_INSTRUCTIONS_PAGE = 4;

function valuesFor(data: Form1099IntData): Record<string, string> {
  return {
    year: String(data.year),
    payer: [data.payer.name, data.payer.address, data.payer.cityStateZip, data.payer.phone].filter(Boolean).join("\n"),
    payerTin: data.payer.tin,
    recipientTin: data.recipient.tin,
    recipientName: data.recipient.name,
    recipientStreet: data.recipient.address,
    recipientCity: data.recipient.cityStateZip,
    account: data.accountNumber ?? "",
    box1: (data.interest / 100).toFixed(2),
  };
}

/**
 * Fill Copy B, Copy 2 and Copy 1 of Form 1099-INT and return what was written
 * per copy. Copy A is left blank: the downloadable Copy A is not scannable and
 * must not be sent to the IRS.
 */
export async function fillForm1099IntFields(template: Uint8Array, data: Form1099IntData) {
  const doc = await PDFDocument.load(template);
  const form = doc.getForm();
  const values = valuesFor(data);
  const written: Record<string, Record<string, string>> = {};

  for (const copy of COPIES) {
    written[copy.key] = {};
    const fields = form.getFields().filter((f) => f instanceof PDFTextField && f.getName().includes(`.${copy.group}.`));
    for (const [name, [x, y]] of Object.entries(FIELD_AT)) {
      const field = fields.find((f) => {
        const rect = f.acroField.getWidgets()[0].getRectangle();
        return Math.abs(rect.x - x) <= 2 && Math.abs(rect.y - y) <= 2;
      }) as PDFTextField | undefined;
      if (!field) throw new Error(`The 1099-INT template has no "${name}" field on Copy ${copy.key} — has the form been revised?`);
      const value = values[name];
      // Some fields carry a character limit meant for typing; a programmatic fill may exceed it.
      if (field.getMaxLength() !== undefined && value.length > field.getMaxLength()!) field.setMaxLength(undefined);
      field.setText(value);
      written[copy.key][name] = value;
    }
  }
  return { doc, written };
}

/**
 * A ready-to-print PDF: Copy B with the recipient's instructions, then Copy 2
 * and Copy 1, with the fields flattened so they can't be edited by accident.
 */
export async function fillForm1099Int(template: Uint8Array, data: Form1099IntData): Promise<Uint8Array> {
  const { doc } = await fillForm1099IntFields(template, data);
  doc.getForm().flatten();
  const out = await PDFDocument.create();
  const order = [COPIES[0].page, RECIPIENT_INSTRUCTIONS_PAGE, COPIES[1].page, COPIES[2].page];
  for (const page of await out.copyPages(doc, order)) out.addPage(page);
  out.setTitle(`Form 1099-INT ${data.year} - ${data.recipient.name}`);
  return out.save();
}

export async function loadForm1099IntTemplate(): Promise<Uint8Array> {
  return readFile(FORM_1099_INT_TEMPLATE);
}
