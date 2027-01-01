# 🌱 Beanstalk

Self-hosted double-entry accounting for small business — a QuickBooks replacement that keeps
your books in a local SQLite file and your documents in your own Google Drive.

## Features

- **Double-entry ledger** — every transaction is a balanced journal entry (debits = credits,
  enforced at the API). Void or edit entries with full line detail.
- **Chart of accounts with nesting** — assets, liabilities, equity, income, and expenses;
  sub-accounts roll up into their parents. A standard chart (with IRS Schedule C tax-line
  mappings) is seeded into every new business.
- **Multi-business** — create and manage any number of businesses and switch between them
  from the sidebar. Each keeps its own accounts, entries, invoices, tags, and documents.
- **Invoices** — draft → sent (posts Accounts Receivable) → paid (records the deposit),
  with partial payments, void, customer management, and auto-numbering.
- **Recurring transactions** — repeat any entry daily/weekly/monthly/yearly at an interval,
  with optional end date, auto-post or manual confirmation, catch-up posting, and pause/resume.
- **Tags** — color-coded labels across transactions (projects, clients, locations); filter
  the register by tag.
- **Reports for tax season** — Profit & Loss, Balance Sheet, Trial Balance, General Ledger,
  and a Tax Summary grouped by tax line for your accountant. All exportable as CSV.
- **Google Workspace document storage** — receipts, contracts, and statements upload to
  `Beanstalk/<business>` in your Google Drive and link to transactions and invoices.
- **Dark & light themes** — follows your system, toggleable from the sidebar.

## Stack

Next.js 16 (App Router, server actions) · TypeScript · Prisma 6 + SQLite · Tailwind CSS 4 ·
next-themes · googleapis

## Getting started

Run your real books (production):

```bash
npm install
cp .env.example .env         # required: provides DATABASE_URL (edit for Google Drive, etc.)
npx prisma migrate deploy    # creates prisma/beanstalk.db from the migrations
npm run start:prod           # build + serve at http://localhost:3000
```

Create your first business on the Businesses page — the chart of accounts is seeded
automatically.

### Contributing / development

The dev server runs against a throwaway `sandbox.db`, so it never touches your real
books:

```bash
npm install
cp .env.example .env         # DATABASE_URL is needed even though dev overrides it
npm run seed                 # creates sandbox.db from migrations + a demo business
npm run dev                  # hot-reloading dev server at http://localhost:3001
```

Before opening a PR: `npm run lint`, `npm run typecheck`, and `npm test` should all pass.
See [CONTRIBUTING.md](CONTRIBUTING.md). All amounts are stored as integer cents; dates
are stored as UTC dates.

## Running Beanstalk: production vs. development

Beanstalk runs in two independent modes that **never share data**, so day-to-day
bookkeeping is never disturbed by building new features:

| | Production (your real books) | Development (building features) |
| --- | --- | --- |
| Start with | `npm run start:prod` | `npm run dev` |
| URL | http://localhost:3000 | http://localhost:3001 |
| Database | `DATABASE_URL` in `.env` (default `prisma/beanstalk.db`) | `prisma/sandbox.db` |
| Reflects code changes | only after a rebuild | instantly (hot reload) |

- **Production** serves a compiled build and is your daily driver. It's stable — it won't
  stop when you edit code. To roll new features in, run `npm run start:prod` again (it
  rebuilds, then serves).
- **Production answers only to this machine** (`-H 127.0.0.1`). To reach it from other
  devices, put an HTTPS proxy in front, e.g. `tailscale serve --bg --https=8443 http://127.0.0.1:3000`.
- **Development** hot-reloads on every edit but runs against a throwaway `sandbox.db`, so
  experiments, test transactions, and trial migrations can't touch your real books.
- Keep the production database **out of any file-sync folder** (Dropbox, iCloud, Resilio…):
  sync can roll it back or corrupt it. Put it somewhere local and point `.env` at it with an
  absolute path, e.g. `DATABASE_URL="file:/Users/you/beanstalk-data/beanstalk.db"`.
- For an always-on production server that survives reboots/crashes, use a process manager:
  `pm2 start "npm start" --name beanstalk`.

### Promoting a change from development to production

1. Build & verify the feature in dev (`npm run dev`); schema changes go through
   `npm run db:migrate` (which targets the sandbox).
2. Apply any new migrations to your real books: `npm run db:deploy`
   (back up your database first — `sqlite3 <your .db> ".backup '<somewhere safe>.db'"`).
3. Rebuild and restart production: `npm run start:prod`.
4. Re-clone the sandbox so dev mirrors live data again: `npm run sandbox:refresh`.

## Logins

Beanstalk is open to anyone who can reach it until the first person sets up a login. From
then on, everything needs an email, a password, and a code from an authenticator app.

```bash
npm run user -- add you@example.com "Your name"   # adds an owner, prints a one-time setup link
npm run user -- reset you@example.com             # lost phone or password: start that person over
npm run user -- list
```

Add everyone else in Settings → Users. Access is set one business at a time:

| | Owner | Bookkeeper | Viewer |
|---|---|---|---|
| Businesses | all | the ones chosen | the ones chosen |
| See books, reports and documents; export | ✓ | ✓ | ✓ |
| Change the books, reconcile, import | ✓ | ✓ | |
| Full tax IDs, tax packet | ✓ | ✓ | |
| Closing date, businesses, users, backups, Google Drive | ✓ | | |

- Access is read on every request, so a change applies to the person's next click.
  Settings → Users keeps a log of changes.
- Permission checks live in `src/lib/access.ts`. An action on a record starts with
  `requireEditRecord()`, and ids sent in a form go through `checkReferences()`.
- Run these on the computer that runs Beanstalk. For the dev sandbox, prefix them with
  `DATABASE_URL=file:./sandbox.db`.
- A device stays signed in until it goes 7 days unused, and for 30 days at most. Five wrong
  tries pause sign-in for 15 minutes.
- Downloading a backup or full tax IDs, seeing a contact's tax ID, and changing security
  settings ask for a fresh code.
- Two-factor secrets are encrypted with a key in the macOS Keychain (`beanstalk-auth-key`),
  so a restored backup on another Mac needs that key, or a `reset` for each person.
- Settings → Audit log records every change to a business with the name of whoever made it.
  Write through `audited()` and friends in `src/lib/auditLog.ts`, which save the change and its
  record together. Tax IDs are only ever logged as changed, never in full.
- Every page, action and API route must check who is asking; `tests/authCoverage.test.ts`
  fails if one doesn't.

## Automatic backups

`npm run backup` writes a consistent, integrity-checked snapshot of the live database to
`~/beanstalk-backups/beanstalk-YYYY-MM-DD.db` and keeps the newest 30. It is safe to run while
the app is running. Settings → Backup shows when the last snapshot was taken.

- `BACKUP_DIR` — where snapshots go.
- `BACKUP_MIRROR_DIR` — an optional second copy (a synced folder or external drive), so a
  snapshot also exists off this machine. Finished snapshots are safe to sync; the live
  database is not.
- `BACKUP_KEEP` — how many daily snapshots to keep (default 30).

To run it every day on macOS, install the launchd job in
`scripts/com.beanstalk.backup.plist.example` (instructions are in the file). On Linux, a cron
line does the same: `30 12 * * * cd /path/to/beanstalk && npm run backup`.

## Google Drive setup (optional)

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an
   OAuth 2.0 client (Web application) and enable the **Google Drive API**.
2. Add `http://localhost:3000/api/google/callback` as an authorized redirect URI.
3. Copy the client ID/secret into `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
4. Visit **Documents → Connect Google Drive**.

The integration uses the `drive.file` scope, so Beanstalk can only see files it created.

## Useful scripts

| Script | Purpose |
| --- | --- |
| `npm run start:prod` | Build + serve production on :3000 (real books) |
| `npm run dev` | Dev server on :3001 (sandbox db, hot reload) |
| `npm run db:migrate` | Create/apply a schema migration on the sandbox |
| `npm run db:deploy` | Apply committed migrations to the real books |
| `npm run sandbox:refresh` | Re-clone sandbox.db from your real books |
| `npm run db:studio` | Browse the real database in Prisma Studio |
| `npm run db:studio:sandbox` | Browse the sandbox database |
| `npm run seed` | Add the sample demo business (sandbox only) |

## Accounting conventions

- Debits increase assets and expenses; credits increase liabilities, equity, and income.
- Account balances are signed by the account's normal balance, so healthy accounts read
  positive everywhere in the UI.
- The Balance Sheet shows lifetime net income inside equity, so it always ties to assets.
- Voided entries stay in the register for audit but are excluded from every balance and report.
