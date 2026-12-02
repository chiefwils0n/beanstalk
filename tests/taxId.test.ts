import { describe, expect, it } from "vitest";
import { maskTaxId, normalizeTaxId } from "../src/lib/taxId";

describe("normalizeTaxId", () => {
  it("returns null for blank input", () => {
    expect(normalizeTaxId("")).toBeNull();
    expect(normalizeTaxId("   ")).toBeNull();
    expect(normalizeTaxId(null)).toBeNull();
  });

  it("formats nine digits as an EIN unless typed as an SSN", () => {
    expect(normalizeTaxId("123456789")).toBe("12-3456789");
    expect(normalizeTaxId(" 12-3456789 ")).toBe("12-3456789");
    expect(normalizeTaxId("12 3456789")).toBe("12-3456789");
    expect(normalizeTaxId("123-45-6789")).toBe("123-45-6789");
  });

  it("rejects anything that isn't nine digits", () => {
    expect(() => normalizeTaxId("12-345678")).toThrow(/nine digits/);
    expect(() => normalizeTaxId("12-34567890")).toThrow(/nine digits/);
    expect(() => normalizeTaxId("12-34567A9")).toThrow(/nine digits/);
    expect(() => normalizeTaxId("EIN 12-3456789")).toThrow(/nine digits/);
  });
});

describe("maskTaxId", () => {
  it("shows only the last four digits", () => {
    expect(maskTaxId("12-3456789")).toBe("••-•••6789");
    expect(maskTaxId("123-45-6789")).toBe("•••-••-6789");
    expect(maskTaxId(null)).toBe("");
  });
});
