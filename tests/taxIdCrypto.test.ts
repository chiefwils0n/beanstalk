import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENCRYPTED_PREFIX,
  decryptWithKey,
  encryptWithKey,
  isEncryptedTaxId,
  openTaxId,
  parseTaxIdKey,
  resetTaxIdKeyCache,
  sealTaxId,
  taxIdKeyState,
} from "../src/lib/taxIdCrypto";

const KEY_A = Buffer.alloc(32, 7).toString("base64");
const KEY_B = Buffer.alloc(32, 9).toString("base64");

describe("encryptWithKey / decryptWithKey", () => {
  const key = parseTaxIdKey(KEY_A);

  it("round-trips and never stores the plain value", () => {
    const stored = encryptWithKey("12-3456789", key);
    expect(isEncryptedTaxId(stored)).toBe(true);
    expect(stored).not.toContain("3456789");
    expect(decryptWithKey(stored, key)).toBe("12-3456789");
  });

  it("uses a fresh IV, so the same tax ID encrypts differently each time", () => {
    expect(encryptWithKey("12-3456789", key)).not.toBe(encryptWithKey("12-3456789", key));
  });

  it("returns null for the wrong key, tampering, or values that aren't ours", () => {
    const stored = encryptWithKey("12-3456789", key);
    expect(decryptWithKey(stored, parseTaxIdKey(KEY_B))).toBeNull();
    const flipped = stored.slice(0, -3) + (stored.at(-3) === "A" ? "B" : "A") + stored.slice(-2);
    expect(decryptWithKey(flipped, key)).toBeNull();
    expect(decryptWithKey("12-3456789", key)).toBeNull();
    expect(decryptWithKey(`${ENCRYPTED_PREFIX}AAAA`, key)).toBeNull();
  });

  it("rejects keys that aren't 32 bytes", () => {
    expect(() => parseTaxIdKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("sealTaxId / openTaxId", () => {
  const original = process.env.TAX_ID_KEY;
  beforeEach(() => resetTaxIdKeyCache());
  afterEach(() => {
    if (original === undefined) delete process.env.TAX_ID_KEY;
    else process.env.TAX_ID_KEY = original;
    resetTaxIdKeyCache();
  });

  it("encrypts with the configured key and reads it back", () => {
    process.env.TAX_ID_KEY = KEY_A;
    expect(taxIdKeyState().source).toBe("env");
    const stored = sealTaxId("123-45-6789")!;
    expect(isEncryptedTaxId(stored)).toBe(true);
    expect(openTaxId(stored)).toEqual({ value: "123-45-6789", locked: false });
    expect(sealTaxId(null)).toBeNull();
    expect(openTaxId(null)).toEqual({ value: null, locked: false });
  });

  it("still reads plain values saved before encryption was turned on", () => {
    process.env.TAX_ID_KEY = KEY_A;
    expect(openTaxId("12-3456789")).toEqual({ value: "12-3456789", locked: false });
  });

  it("reports a value as locked when the key is the wrong one", () => {
    process.env.TAX_ID_KEY = KEY_A;
    const stored = sealTaxId("12-3456789")!;
    process.env.TAX_ID_KEY = KEY_B;
    resetTaxIdKeyCache();
    expect(openTaxId(stored)).toEqual({ value: null, locked: true });
  });

  it("refuses to save when the key is malformed rather than fall back to plain text", () => {
    process.env.TAX_ID_KEY = "not-a-real-key";
    expect(taxIdKeyState().error).toMatch(/could not be read/);
    expect(() => sealTaxId("12-3456789")).toThrow(/not saved/);
  });
});
