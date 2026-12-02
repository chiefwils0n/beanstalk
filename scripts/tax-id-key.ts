/**
 * Manage encryption of contact tax IDs (see src/lib/taxIdCrypto.ts).
 *
 * Usage (run through `npm run taxid -- <command>`, which reads DATABASE_URL from .env;
 * prefix with DATABASE_URL=file:./sandbox.db to target the dev sandbox):
 *
 *   status            Show where the key comes from and how many tax IDs are encrypted.
 *   init              Create a random key in the macOS login Keychain (never printed).
 *   encrypt           Dry run: count the plain-text tax IDs that would be encrypted.
 *   encrypt --apply   Encrypt every plain-text tax ID in the database.
 *
 * The key is the only way to read encrypted tax IDs. To back it up, copy it into a
 * password manager:
 *   security find-generic-password -s beanstalk-tax-id-key -a beanstalk -w
 * To restore it on another Mac:
 *   security add-generic-password -s beanstalk-tax-id-key -a beanstalk -w '<key>'
 * On other systems set TAX_ID_KEY (base64, 32 bytes) in the server's environment.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  decryptWithKey,
  encryptWithKey,
  isEncryptedTaxId,
  resetTaxIdKeyCache,
  taxIdKeyState,
} from "../src/lib/taxIdCrypto";

const prisma = new PrismaClient();

async function counts() {
  const rows = await prisma.contact.findMany({ where: { taxId: { not: null } }, select: { id: true, taxId: true } });
  const encrypted = rows.filter((r) => isEncryptedTaxId(r.taxId));
  return { rows, encrypted, plain: rows.filter((r) => !isEncryptedTaxId(r.taxId)) };
}

async function status() {
  const state = taxIdKeyState();
  const { encrypted, plain } = await counts();
  console.log(`Database:   ${process.env.DATABASE_URL ?? "(DATABASE_URL not set)"}`);
  console.log(`Key:        ${state.key ? `found (${state.source})` : state.error ? `ERROR - ${state.error}` : "none - encryption is off"}`);
  console.log(`Tax IDs:    ${encrypted.length} encrypted, ${plain.length} plain text`);
  if (state.key) {
    const unreadable = encrypted.filter((r) => decryptWithKey(r.taxId!, state.key) === null).length;
    console.log(`Readable:   ${encrypted.length - unreadable} of ${encrypted.length} encrypted values decrypt with this key`);
  }
}

function init() {
  const state = taxIdKeyState();
  if (state.key) {
    console.log(`A key already exists (${state.source}); nothing changed.`);
    return;
  }
  if (state.error) throw new Error(state.error);
  if (process.platform !== "darwin") {
    throw new Error("No Keychain on this system. Generate a key with `openssl rand -base64 32` and set TAX_ID_KEY instead.");
  }
  execFileSync(
    "/usr/bin/security",
    [
      "add-generic-password",
      "-s", KEYCHAIN_SERVICE,
      "-a", KEYCHAIN_ACCOUNT,
      "-l", "Beanstalk tax ID encryption key",
      "-w", randomBytes(32).toString("base64"),
    ],
    { stdio: ["ignore", "ignore", "inherit"] }
  );
  resetTaxIdKeyCache();
  if (!taxIdKeyState().key) throw new Error("The key was written but could not be read back");
  console.log(`Created a key in the login Keychain (service "${KEYCHAIN_SERVICE}").`);
  console.log("Back it up: without it, encrypted tax IDs cannot be recovered.");
}

async function encrypt(apply: boolean) {
  const state = taxIdKeyState();
  if (!state.key) throw new Error(state.error ?? "No key configured - run `init` first");
  const { plain, encrypted } = await counts();
  console.log(`${plain.length} plain-text tax ID(s) to encrypt; ${encrypted.length} already encrypted.`);
  if (!apply) {
    console.log("Dry run - add --apply to encrypt them.");
    return;
  }
  for (const row of plain) {
    const sealed = encryptWithKey(row.taxId!, state.key);
    if (decryptWithKey(sealed, state.key) !== row.taxId) throw new Error("Round-trip check failed; nothing more was changed");
    await prisma.contact.update({ where: { id: row.id }, data: { taxId: sealed } });
  }
  // SQLite leaves overwritten values readable in free pages of the file.
  // Rebuilding the file drops them, so no plain-text copy survives the conversion.
  await prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
  await prisma.$executeRawUnsafe("VACUUM");
  console.log("Compacted the database file to remove the old plain-text values.");
  const after = await counts();
  console.log(`Done: ${after.encrypted.length} encrypted, ${after.plain.length} plain text.`);
}

async function main() {
  const [command, flag] = process.argv.slice(2);
  if (command === "status") await status();
  else if (command === "init") init();
  else if (command === "encrypt") await encrypt(flag === "--apply");
  else {
    console.log("Usage: npm run taxid -- status | init | encrypt [--apply]");
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
