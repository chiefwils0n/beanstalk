import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Field-level encryption for contact tax IDs (EIN / SSN), so the database file
// and every backup of it hold only ciphertext. AES-256-GCM, one random 96-bit
// IV per value. The key lives outside the database: in the TAX_ID_KEY
// environment variable (base64, 32 bytes) or, on macOS, in the login Keychain.
// With no key configured, tax IDs are stored as plain text (encryption is off).

export const KEYCHAIN_SERVICE = "beanstalk-tax-id-key";
export const KEYCHAIN_ACCOUNT = "beanstalk";
export const ENCRYPTED_PREFIX = "enc:v1:";

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function isEncryptedTaxId(value: string | null | undefined): boolean {
  return !!value && value.startsWith(ENCRYPTED_PREFIX);
}

/** Decode a base64 key, insisting on 32 bytes. */
export function parseTaxIdKey(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length !== 32) throw new Error("The tax ID key must be 32 bytes, base64-encoded");
  return key;
}

export function encryptWithKey(plain: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ENCRYPTED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** Decrypt a stored value; null when it is not ours, is corrupt, or the key is wrong. */
export function decryptWithKey(stored: string, key: Buffer): string | null {
  if (!isEncryptedTaxId(stored)) return null;
  try {
    const raw = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), "base64");
    if (raw.length <= IV_BYTES + TAG_BYTES) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type TaxIdKeyState =
  | { key: Buffer; source: "env" | "keychain"; error?: undefined }
  | { key: null; source: "none"; error?: string };

let cached: { state: TaxIdKeyState; at: number } | undefined;
/** How long a "no key" answer is reused before asking the Keychain again. */
const MISSING_TTL_MS = 10_000;

/** Forget the cached key (tests, and after the key is created). */
export function resetTaxIdKeyCache() {
  cached = undefined;
}

/**
 * The encryption key, if one is configured. `error` is set when a key should
 * exist but can't be read (locked Keychain, malformed value) — callers must
 * then refuse to save rather than fall back to plain text.
 */
export function taxIdKeyState(): TaxIdKeyState {
  if (cached && (cached.state.key || Date.now() - cached.at < MISSING_TTL_MS)) return cached.state;
  const remember = (state: TaxIdKeyState) => {
    cached = { state, at: Date.now() };
    return state;
  };
  try {
    const env = process.env.TAX_ID_KEY;
    if (env) return remember({ key: parseTaxIdKey(env), source: "env" });
    if (process.platform !== "darwin") return remember({ key: null, source: "none" });
    const out = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    return remember({ key: parseTaxIdKey(out), source: "keychain" });
  } catch (err) {
    // `security` exits 44 when the item simply doesn't exist: encryption is off.
    if ((err as { status?: number }).status === 44) return remember({ key: null, source: "none" });
    return remember({ key: null, source: "none", error: "The tax ID encryption key could not be read" });
  }
}

/**
 * Prepare a tax ID for storage: encrypted when a key is configured, unchanged
 * when encryption is off. Throws when the key exists but can't be read.
 */
export function sealTaxId(plain: string | null): string | null {
  if (!plain) return null;
  const state = taxIdKeyState();
  if (state.error) throw new Error(`${state.error}, so the tax ID was not saved. Unlock your Keychain and try again.`);
  return state.key ? encryptWithKey(plain, state.key) : plain;
}

/**
 * Read a stored tax ID. `locked` means it is encrypted and can't be decrypted
 * right now (no key, or the wrong one) — show that, never the ciphertext.
 */
export function openTaxId(stored: string | null | undefined): { value: string | null; locked: boolean } {
  if (!stored) return { value: null, locked: false };
  if (!isEncryptedTaxId(stored)) return { value: stored, locked: false };
  const { key } = taxIdKeyState();
  const value = key ? decryptWithKey(stored, key) : null;
  return { value, locked: value === null };
}
