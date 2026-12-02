/**
 * Clean up a taxpayer ID (EIN or SSN) typed into a form. Returns null for
 * blank input and throws when it isn't nine digits. Input written like an SSN
 * (123-45-6789) keeps that shape; anything else is stored as an EIN (12-3456789).
 */
export function normalizeTaxId(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 9 || /[^\d\s-]/.test(raw)) {
    throw new Error("Tax ID must be nine digits, like 12-3456789 (EIN) or 123-45-6789 (SSN)");
  }
  return /^\d{3}-\d{2}-\d{4}$/.test(raw)
    ? raw
    : `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

/** A tax ID with all but the last four digits hidden, for on-screen lists. */
export function maskTaxId(taxId: string | null | undefined): string {
  if (!taxId) return "";
  let seen = 0;
  const total = taxId.replace(/\D/g, "").length;
  return taxId.replace(/\d/g, (digit) => (++seen > total - 4 ? digit : "•"));
}
