import { truncateTaxId } from "./form1099Int";
import type { Form1099IntData } from "./form1099IntPdf";
import { openTaxId } from "./taxIdCrypto";

type Party = {
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};
type BusinessLike = Party & { legalName: string | null; taxId: string | null; phone: string | null };
type ContactLike = Party & { taxId: string | null };

const cityStateZip = (p: Party) =>
  [p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/**
 * Everything that goes on one payee's Form 1099-INT, plus what is still
 * missing. `truncate` hides all but the last four digits of the recipient's
 * tax ID, as allowed on the recipient's copies.
 */
export function prepareForm1099Int(input: {
  business: BusinessLike;
  contact: ContactLike;
  year: number;
  interest: number;
  truncate: boolean;
}): { data: Form1099IntData; problems: string[]; blocking: boolean } {
  const { business, contact, year, interest, truncate } = input;
  const tin = openTaxId(contact.taxId);
  const problems: string[] = [];
  if (!business.taxId) problems.push("Your business has no tax ID (Settings → Businesses).");
  if (!business.address || !business.city || !business.state || !business.zip) {
    problems.push("Your business mailing address is incomplete (Settings → Businesses).");
  }
  if (tin.locked) problems.push("The recipient's tax ID is on file but can't be decrypted right now.");
  else if (!tin.value) problems.push("The recipient has no tax ID on file.");
  if (!contact.address || !contact.city || !contact.state || !contact.zip) {
    problems.push("The recipient's mailing address is incomplete.");
  }
  if (interest <= 0) problems.push(`No interest was paid to this contact in ${year}.`);

  return {
    data: {
      year,
      payer: {
        name: business.legalName || business.name,
        address: business.address ?? "",
        cityStateZip: cityStateZip(business),
        phone: business.phone ?? "",
        tin: business.taxId ?? "",
      },
      recipient: {
        name: contact.name,
        address: contact.address ?? "",
        cityStateZip: cityStateZip(contact),
        tin: tin.value ? (truncate ? truncateTaxId(tin.value) : tin.value) : "",
      },
      interest,
    },
    problems,
    // A form with no amount, or with a tax ID we can't read, must not be produced at all.
    blocking: interest <= 0 || tin.locked,
  };
}
