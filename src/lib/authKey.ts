import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { decryptWithKey, encryptWithKey, KEYCHAIN_ACCOUNT, parseTaxIdKey } from "./taxIdCrypto";

// Encrypts two-factor secrets, so a copy of the database (or a backup) isn't
// enough to generate someone's codes. Same scheme as tax IDs, separate key: in
// the AUTH_KEY environment variable (base64, 32 bytes) or the macOS Keychain.

export const AUTH_KEYCHAIN_SERVICE = "beanstalk-auth-key";

let cached: Buffer | undefined;

function readKey(): Buffer | null {
  if (cached) return cached;
  if (process.env.AUTH_KEY) return (cached = parseTaxIdKey(process.env.AUTH_KEY));
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", AUTH_KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    return (cached = parseTaxIdKey(out));
  } catch (err) {
    if ((err as { status?: number }).status === 44) return null; // no such item
    throw new Error("The two-factor key could not be read. Unlock your Keychain and try again.");
  }
}

function requireKey(): Buffer {
  const key = readKey();
  if (!key) throw new Error("The two-factor key is missing. Restore it, or run `npm run user` on this computer.");
  return key;
}

/** Create the key in the login Keychain if there isn't one. Returns true if it made one. */
export function ensureAuthKey(): boolean {
  if (readKey()) return false;
  if (process.platform !== "darwin") {
    throw new Error("No Keychain on this system. Generate a key with `openssl rand -base64 32` and set AUTH_KEY.");
  }
  execFileSync(
    "/usr/bin/security",
    [
      "add-generic-password",
      "-s", AUTH_KEYCHAIN_SERVICE,
      "-a", KEYCHAIN_ACCOUNT,
      "-l", "Beanstalk two-factor key",
      "-w", randomBytes(32).toString("base64"),
    ],
    { stdio: ["ignore", "ignore", "inherit"] }
  );
  if (!readKey()) throw new Error("The key was written but could not be read back");
  return true;
}

export function sealSecret(plain: string): string {
  return encryptWithKey(plain, requireKey());
}

export function openSecret(stored: string): string {
  const plain = decryptWithKey(stored, requireKey());
  if (plain === null) throw new Error("The two-factor secret can't be decrypted with this key");
  return plain;
}
