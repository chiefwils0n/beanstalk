/**
 * Manage who can sign in. Run on the computer that runs Beanstalk:
 *
 *   npm run user -- list
 *   npm run user -- add you@example.com "Your name"   Adds an owner and prints a one-time
 *                                                     setup link. Add anyone else in
 *                                                     Settings > Users.
 *   npm run user -- reset you@example.com             Lost phone or password: signs the
 *                                                     person out everywhere and prints a
 *                                                     new setup link.
 *
 * Logins turn on when the first person finishes setup, and stay on.
 * Prefix with DATABASE_URL=file:./sandbox.db for the dev sandbox.
 *
 * Two-factor secrets are encrypted with a key in the login Keychain. To move to
 * another Mac, copy it across (or reset each user there):
 *   security find-generic-password -s beanstalk-auth-key -a beanstalk -w
 */
import { PrismaClient } from "@prisma/client";
import { createUser, normalizeEmail, resetUser } from "../src/lib/authCore";
import { ensureAuthKey } from "../src/lib/authKey";

const prisma = new PrismaClient();
const sandbox = (process.env.DATABASE_URL ?? "").includes("sandbox");
const base = sandbox ? "http://localhost:3001" : "http://localhost:3000";

function printLink(token: string) {
  console.log(`\nOpen this link within an hour. It works once, so don't share it:\n\n  ${base}/setup/${token}\n`);
}

async function main() {
  const [command, email = "", name = ""] = process.argv.slice(2);
  console.log(sandbox ? "Database: sandbox" : "Database: live books");
  if (command === "list") {
    const users = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
    if (users.length === 0) console.log("No users yet, so logins are off.");
    for (const u of users) console.log(`${u.email}  ${u.name}  ${u.owner ? "owner" : "limited"}  ${u.totpEnabledAt ? "ready" : "setup not finished"}`);
  } else if (command === "add" && /^\S+@\S+$/.test(email) && name.trim()) {
    if (await prisma.user.findUnique({ where: { email: normalizeEmail(email) } })) {
      throw new Error("That email already has a login. Use `reset` to start it over.");
    }
    if (ensureAuthKey()) console.log("Created the two-factor key in your login Keychain.");
    printLink(await createUser(prisma, email, name, { owner: true }));
  } else if (command === "reset" && email) {
    const user = await prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
    if (!user) throw new Error("No login with that email.");
    if (ensureAuthKey()) console.log("Created the two-factor key in your login Keychain.");
    printLink(await resetUser(prisma, user.id));
  } else {
    console.log('Usage: npm run user -- list | add <email> "<name>" | reset <email>');
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
