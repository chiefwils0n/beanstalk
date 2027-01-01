import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Passwords are stored as scrypt hashes: `scrypt$N$r$p$salt$hash` (base64).

const N = 2 ** 15;
const R = 8;
const P = 3;
const KEY_BYTES = 32;

export const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 200;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, { N: n, r, p, maxmem: 256 * n * r }, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  );
}

/** What's wrong with a proposed password, or null if it's fine. */
export function passwordProblem(password: string, email = ""): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (new Set(password).size < 5) return "That password is too repetitive.";
  if (email && password.toLowerCase().includes(email.toLowerCase())) return "Don't include your email address.";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

let dummy: Promise<string> | undefined;

/**
 * Check a password. With no stored hash it still does the same work, so a
 * sign-in attempt takes as long for an unknown email as for a real one.
 */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const real = !!stored;
  const [scheme, n, r, p, salt, hash] = (stored ?? (await (dummy ??= hashPassword("no such user")))).split("$");
  if (scheme !== "scrypt" || !salt || !hash || password.length > MAX_PASSWORD_LENGTH) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
  return expected.length === actual.length && timingSafeEqual(expected, actual) && real;
}
