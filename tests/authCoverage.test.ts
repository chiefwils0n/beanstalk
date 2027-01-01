import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isPublicPath, safeNext } from "../src/lib/authPaths";

// Fails when a new page, server action or API route forgets its sign-in check.

const files = (readdirSync("src", { recursive: true }) as string[]).map((f) => join("src", f));
const read = (file: string) => readFileSync(file, "utf8");

/** Exported functions of a file, as [name, source up to the next export]. */
function exportedFunctions(file: string): [string, string][] {
  return read(file)
    .split(/^export async function /m)
    .slice(1)
    .map((chunk) => [chunk.match(/^\w+/)![0], chunk]);
}

const GUARD =
  /await (requireUser|requireBusiness|requireEditableBusiness|requireOwner|getActiveBusiness|requireSession|requireVerified|verifiedDownload)\(|getActiveBusiness\(\),/;

/** An action's first statement, skipping the line that reads the id it is about to check. */
const firstStep = (body: string) => body.replace(/^  const id = str\(formData, "id"\);\n/m, "").match(/[)>] \{\n  (.*)/)?.[1] ?? "";

describe("sign-in checks", () => {
  it("guard every server action before it does anything", () => {
    const actionFiles = files.filter((f) => /\.tsx?$/.test(f) && /^\s*["']use server["']/m.test(read(f)));
    expect(actionFiles.sort()).toEqual(["src/lib/actions.ts", "src/lib/authActions.ts", "src/lib/userActions.ts"]);

    const actions = exportedFunctions("src/lib/actions.ts");
    expect(actions.length).toBeGreaterThan(60);
    // Signed in is not enough to change the books: it takes a role in that business.
    const guard = /^(const \w+ = )?await (requireEditableBusiness|requireEditRecord|requireOwner|requireView)\(/;
    const unguarded = actions.filter(([, body]) => !guard.test(firstStep(body)));
    expect(unguarded.map(([name]) => name)).toEqual(["applyTransactionFilter", "clearTransactionFilter"]);
    for (const [, body] of unguarded) expect(firstStep(body)).toBe("await requireUser();");

    const userActions = exportedFunctions("src/lib/userActions.ts");
    expect(userActions.length).toBe(4);
    for (const [, body] of userActions) {
      expect(body).toMatch(/\{\n  await requireOwner\(\);\n  const session = await requireVerified\(/);
    }
    expect(read("src/lib/actions.ts")).not.toMatch(/^export (const|let|default|function)/m);
  });

  it("leave only the sign-in and setup steps open", () => {
    const open = exportedFunctions("src/lib/authActions.ts").filter(
      ([, body]) => !/await require(Session|Verified)\(/.test(body)
    );
    expect(open.map(([name]) => name).sort()).toEqual([
      "cancelSignInAction",
      "finishSetupAction",
      "logoutAction",
      "setupPasswordAction",
      "signInAction",
      "signInCodeAction",
    ]);
  });

  it("guard every API route", () => {
    const routes = files.filter((f) => f.endsWith("route.ts"));
    expect(routes.length).toBeGreaterThan(5);
    const unguarded = routes.flatMap((f) =>
      exportedFunctions(f)
        .filter(([, body]) => !GUARD.test(body))
        .map(([name]) => [f, name].join(" "))
    );
    expect(unguarded).toEqual([]);
  });

  it("guard every page that isn't public", () => {
    const open = files.filter((f) => f.endsWith("page.tsx") && !GUARD.test(read(f)));
    expect(open.sort()).toEqual([
      "src/app/login/page.tsx",
      "src/app/settings/page.tsx", // only redirects
      "src/app/setup/[token]/page.tsx",
    ]);
  });
});

describe("audit log", () => {
  it("records every action that changes something", () => {
    const quiet = [
      "applyTransactionFilter", // only remembers a filter
      "clearTransactionFilter",
      "switchBusiness",
      "previewImport", // only reads
      "addImportRule", // these three go through saveImportRule
      "createImportRule",
      "updateImportRule",
    ];
    const logs = /\b(audited|auditedCreate|auditedIn|recordEntryAudit|recordChecked|recordOwnerEvent|postOccurrence|runDueRecurring)\(/;
    const silent = exportedFunctions("src/lib/actions.ts").filter(([, body]) => !logs.test(body.split("\n}\n")[0]));
    expect(silent.map(([name]) => name).sort()).toEqual(quiet.sort());
    expect(read("src/lib/actions.ts")).toMatch(/async function saveImportRule[\s\S]*?audited\("importRule"/);
  });
  it("is written in the same transaction as the change", () => {
    const direct = read("src/lib/actions.ts").match(/\bprisma\.\w+\.(create|update|delete|upsert)\w*\(/g);
    expect(direct).toEqual(["prisma.contactType.createMany("]); // the two starter types of a new business
  });
});

describe("business checks", () => {
  it("cover every page that loads one record by its id", () => {
    const pages = files.filter((f) => f.endsWith("page.tsx") && /\.findUnique(OrThrow)?\(/.test(read(f)));
    expect(pages.length).toBeGreaterThan(5);
    expect(pages.filter((f) => !/await (requireView|requireEdit|requireOwner)\(/.test(read(f)))).toEqual([]);
  });
  it("cover every settings page", () => {
    const pages = files.filter((f) => /^src\/app\/settings\/.+\/page\.tsx$/.test(f));
    const open = pages.filter((f) => !/await (requireEditableBusiness|requireEdit|requireOwner)\(/.test(read(f)));
    expect(open.sort()).toEqual(["src/app/settings/account/page.tsx", "src/app/settings/audit/page.tsx"]);
  });
  it("are the only way to list businesses", () => {
    const listing = files.filter((f) => /\.tsx?$/.test(f) && /\bbusiness\.find(Many|First)\(/.test(read(f)));
    expect(listing.sort()).toEqual([
      "src/app/settings/businesses/page.tsx", // owners only
      "src/app/settings/users/page.tsx", // owners only
      "src/lib/access.ts",
      "src/lib/accessCore.ts",
      "src/lib/userActions.ts", // owners only
    ]);
  });
});

describe("paths", () => {
  it("only sign-in and setup are public", () => {
    expect(["/login", "/setup/abc"].every(isPublicPath)).toBe(true);
    expect(["/", "/login/x", "/loginx", "/setup", "/setup/a/b", "/api/backup"].some(isPublicPath)).toBe(false);
  });
  it("return only to pages inside the app", () => {
    expect(safeNext("/reports?year=2026")).toBe("/reports?year=2026");
    const bad = [
      null,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/.//evil.example",
      "javascript:alert(1)",
      "/login",
    ];
    for (const next of bad) expect(safeNext(next)).toBe("/");
  });
});
