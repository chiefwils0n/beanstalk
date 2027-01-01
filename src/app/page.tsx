import Link from "next/link";
import Image from "next/image";
import { prisma } from "../lib/db";
import { requireBusiness } from "../lib/business";
import { profitAndLoss, balanceSheet } from "../lib/accounting";
import { countDueRecurring } from "../lib/recurring";
import { runAllDueRecurring } from "../lib/actions";
import { formatMoney, formatDate, todayUTC, toDateInput } from "../lib/money";
import { cashOnHand, needsAttention, propertyScorecard, rentThisMonth } from "../lib/dashboardData";
import type { RentStatus } from "../lib/dashboard";
import { tint } from "../lib/tint";
import { EditOnly, PermittedLink } from "../components/Gate";

const RENT_BADGES: Record<RentStatus, { text: string; className: string }> = {
  paid: { text: "Paid", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  partial: { text: "Partial", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  unpaid: { text: "Not yet", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
};

// Tinted header band, in the same palette as the summary
// cards above and the report section headers. Literal class names so Tailwind
// keeps them.
const PANEL_TONES = {
  amber: "bg-amber-50 dark:bg-amber-950/40",
  emerald: "bg-emerald-50 dark:bg-emerald-950/40",
  sky: "bg-sky-50 dark:bg-sky-950/40",
  indigo: "bg-indigo-50 dark:bg-indigo-950/40",
  slate: "bg-slate-100 dark:bg-slate-800/40",
  rose: "bg-rose-50 dark:bg-rose-950/40",
} as const;

/** A dashboard panel: coloured header (title on the left, optional link or note on the right) over its content. */
function Panel({
  title,
  tone,
  aside,
  flush = false,
  children,
}: {
  title: string;
  tone: keyof typeof PANEL_TONES;
  aside?: React.ReactNode;
  /** Content runs edge to edge (wide tables) instead of being padded. */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="card overflow-hidden p-0">
      <header className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 ${PANEL_TONES[tone]}`}>
        <h2 className="font-semibold">{title}</h2>
        {aside}
      </header>
      <div className={flush ? "overflow-x-auto" : "px-4 py-3"}>{children}</div>
    </section>
  );
}

/** Net amounts read red when negative. */
function netTone(value: number): string {
  return value < 0 ? "text-red-600 dark:text-red-400" : "";
}

export default async function Dashboard() {
  const business = await requireBusiness();
  const today = todayUTC();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const yearStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));

  const [mtd, ytd, bs, dueRecurring, recentEntries, openInvoices, cash, scorecard, rent, attention] = await Promise.all([
    profitAndLoss(business.id, monthStart, today),
    profitAndLoss(business.id, yearStart, today),
    balanceSheet(business.id, today),
    countDueRecurring(business.id),
    prisma.journalEntry.findMany({
      where: { businessId: business.id, status: "POSTED" },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 8,
      include: { lines: true, tags: { include: { tag: true } } },
    }),
    prisma.invoice.findMany({
      where: { businessId: business.id, status: "SENT" },
      include: { customer: true },
      orderBy: { dueDate: "asc" },
      take: 5,
    }),
    cashOnHand(business.id, today),
    propertyScorecard(business.id, monthStart, yearStart, today),
    rentThisMonth(business.id, monthStart),
    needsAttention(business.id, today, business.lockDate),
  ]);
  const monthName = monthStart.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const monthRange = `from=${toDateInput(monthStart)}&to=${toDateInput(today)}`;
  const yearRange = `from=${toDateInput(yearStart)}&to=${toDateInput(today)}`;

  const cards = [
    { label: "Income (MTD)", value: mtd.totalIncome, tone: "emerald", icon: "income" },
    { label: "Expenses (MTD)", value: mtd.totalExpenses, tone: "rose", icon: "expense" },
    { label: "Net income (YTD)", value: ytd.netIncome, tone: "sky", icon: "income" },
    { label: "Total assets", value: bs.totalAssets, tone: "indigo", icon: "asset" },
    { label: "Total liabilities", value: bs.totalLiabilities, tone: "amber", icon: "liability" },
  ];

  // Colored tint per tone; text stays neutral (black/white) for
  // readability, matching the Chart of Accounts and report headers.
  const labelText = "text-zinc-600 dark:text-zinc-400";
  const valueText = "text-zinc-900 dark:text-zinc-100";
  const toneStyles: Record<string, { wrap: string; label: string; value: string }> = {
    emerald: { wrap: "bg-emerald-50 dark:bg-emerald-950/40", label: labelText, value: valueText },
    rose: { wrap: "bg-rose-50 dark:bg-rose-950/40", label: labelText, value: valueText },
    sky: { wrap: "bg-sky-50 dark:bg-sky-950/40", label: labelText, value: valueText },
    indigo: { wrap: "bg-indigo-50 dark:bg-indigo-950/40", label: labelText, value: valueText },
    amber: { wrap: "bg-amber-50 dark:bg-amber-950/40", label: labelText, value: valueText },
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">{business.name}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">{formatDate(today)}</p>
        </div>
        <EditOnly businessId={business.id}>
          <Link href="/transactions/new" className="btn btn-primary">
            + New transaction
          </Link>
        </EditOnly>
      </div>

      {dueRecurring > 0 && (
        <form
          action={runAllDueRecurring}
          className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-800 dark:bg-amber-950"
        >
          <span>
            {dueRecurring} recurring transaction{dueRecurring > 1 ? "s are" : " is"} due.
          </span>
          <EditOnly businessId={business.id}>
            <button className="btn btn-sm">Post now</button>
          </EditOnly>
        </form>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-5">
        {cards.map((card) => {
          const t = toneStyles[card.tone];
          return (
            <div
              key={card.label}
              className={`flex items-center gap-4 rounded-xl p-4 shadow-sm ${t.wrap}`}
            >
              <Image
                src={`/icons/${card.icon}.png`}
                alt=""
                width={32}
                height={31}
                className="shrink-0"
              />
              <div className="min-w-0">
                <p className={`text-xs font-semibold uppercase tracking-wide ${t.label}`}>
                  {card.label}
                </p>
                <p className={`mt-0.5 money whitespace-nowrap text-2xl font-bold tracking-tight ${t.value}`}>
                  {formatMoney(card.value)}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {attention.length > 0 && (
        <Panel title="Needs attention" tone="amber">
          <ul className="flex flex-col gap-1 text-sm">
            {attention.map((item) => (
              <li key={item.key} className="flex items-baseline gap-2">
                <span aria-hidden className="text-amber-500">
                  •
                </span>
                <PermittedLink businessId={business.id} href={item.href} className="hover:text-emerald-700 hover:underline dark:hover:text-emerald-400">
                  {item.text}
                </PermittedLink>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          title="Cash on hand"
          tone="emerald"
          aside={
            <EditOnly businessId={business.id}>
              <Link href="/reconcile" className="text-sm text-emerald-700 hover:underline dark:text-emerald-400">
                Reconcile
              </Link>
            </EditOnly>
          }
        >
          {cash.rows.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">No bank accounts with a balance yet.</p>
          ) : (
            <table className="w-full">
              <tbody>
                {cash.rows.map(({ account, balance, lastReconciled }) => (
                  <tr key={account.id}>
                    <td className="td">
                      <Link href={`/reports/general-ledger?account=${account.id}`} className="hover:underline">
                        {account.name}
                      </Link>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {lastReconciled ? `reconciled to ${formatDate(lastReconciled)}` : "never reconciled"}
                      </div>
                    </td>
                    <td className={`td text-right money whitespace-nowrap ${netTone(balance)}`}>{formatMoney(balance)}</td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td className="td font-bold">Total cash</td>
                  <td className={`td text-right money font-bold whitespace-nowrap ${netTone(cash.total)}`}>{formatMoney(cash.total)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </Panel>

        <Panel
          title={`Rent received — ${monthName}`}
          tone="sky"
          aside={
            rent.rows.length > 0 && (
              <span className="text-sm text-zinc-600 dark:text-zinc-400">
                {formatMoney(rent.received)} of {formatMoney(rent.expected)} expected
              </span>
            )
          }
        >
          {rent.rows.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {rent.hasRentAccounts
                ? "No rent recorded this month or in the three months before it."
                : "No rental income account found (tax line or name)."}
            </p>
          ) : (
            <table className="w-full">
              <tbody>
                {rent.rows.map((row) => (
                  <tr key={row.key}>
                    <td className="td">
                      {row.contactId ? (
                        <Link href={`/contacts/${row.contactId}`} className="hover:underline">
                          {row.name}
                        </Link>
                      ) : (
                        <span className="text-zinc-500 dark:text-zinc-400">{row.name}</span>
                      )}
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">{row.property}</div>
                    </td>
                    <td className="td whitespace-nowrap text-sm text-zinc-500 dark:text-zinc-400">
                      {row.receivedOn
                        ? formatDate(row.receivedOn)
                        : row.expected > 0
                          ? `usually ${formatMoney(row.expected)}`
                          : ""}
                    </td>
                    <td className="td text-right money whitespace-nowrap">{row.received === 0 ? "" : formatMoney(row.received)}</td>
                    <td className="td text-right">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${RENT_BADGES[row.status].className}`}>
                        {RENT_BADGES[row.status].text}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      {scorecard.rows.length > 0 && (
        <Panel
          title="Segment performance"
          tone="indigo"
          flush
          aside={
            <div className="flex gap-3 text-sm">
              <Link href={`/reports/profit-loss-by-class?${monthRange}`} className="text-emerald-700 hover:underline dark:text-emerald-400">
                {monthName} detail
              </Link>
              <Link href={`/reports/profit-loss-by-class?${yearRange}`} className="text-emerald-700 hover:underline dark:text-emerald-400">
                Year detail
              </Link>
            </div>
          }
        >
          <table className="w-full">
            <thead>
              <tr>
                <th className="th" />
                <th className="th text-right whitespace-nowrap">Income (MTD)</th>
                <th className="th text-right whitespace-nowrap">Expenses (MTD)</th>
                <th className="th text-right whitespace-nowrap">Net (MTD)</th>
                <th className="th text-right whitespace-nowrap">Income (YTD)</th>
                <th className="th text-right whitespace-nowrap">Expenses (YTD)</th>
                <th className="th text-right whitespace-nowrap">Net (YTD)</th>
              </tr>
            </thead>
            <tbody>
              {scorecard.rows.map((row) => (
                <tr key={row.key}>
                  <td className="td whitespace-nowrap font-medium">{row.name}</td>
                  <td className="td text-right money">{formatMoney(row.mtd.income)}</td>
                  <td className="td text-right money">{formatMoney(row.mtd.expenses)}</td>
                  <td className={`td text-right money font-medium ${netTone(row.mtd.net)}`}>{formatMoney(row.mtd.net)}</td>
                  <td className="td text-right money">{formatMoney(row.ytd.income)}</td>
                  <td className="td text-right money">{formatMoney(row.ytd.expenses)}</td>
                  <td className={`td text-right money font-medium ${netTone(row.ytd.net)}`}>{formatMoney(row.ytd.net)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td className="td font-bold">Total</td>
                <td className="td text-right money font-bold">{formatMoney(scorecard.mtd.income)}</td>
                <td className="td text-right money font-bold">{formatMoney(scorecard.mtd.expenses)}</td>
                <td className={`td text-right money font-bold ${netTone(scorecard.mtd.net)}`}>{formatMoney(scorecard.mtd.net)}</td>
                <td className="td text-right money font-bold">{formatMoney(scorecard.ytd.income)}</td>
                <td className="td text-right money font-bold">{formatMoney(scorecard.ytd.expenses)}</td>
                <td className={`td text-right money font-bold ${netTone(scorecard.ytd.net)}`}>{formatMoney(scorecard.ytd.net)}</td>
              </tr>
            </tbody>
          </table>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          title="Recent transactions"
          tone="slate"
          aside={
            <Link href="/transactions" className="text-sm text-emerald-700 hover:underline dark:text-emerald-400">
              View all
            </Link>
          }
        >
          {recentEntries.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">No transactions yet.</p>
          ) : (
            <table className="w-full">
              <tbody>
                {recentEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="td whitespace-nowrap text-zinc-500 dark:text-zinc-400">{formatDate(entry.date)}</td>
                    <td className="td">
                      <Link href={`/transactions/${entry.id}`} className="hover:underline">
                        {entry.memo}
                      </Link>
                      {entry.tags.map(({ tag }) => (
                        <span
                          key={tag.id}
                          className="badge badge-tint ml-1.5"
                          style={tint(tag.color)}
                        >
                          {tag.name}
                        </span>
                      ))}
                    </td>
                    <td className="td text-right money">
                      {formatMoney(entry.lines.reduce((s, l) => s + l.debit, 0))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel
          title="Open invoices"
          tone="rose"
          aside={
            <Link href="/invoices" className="text-sm text-emerald-700 hover:underline dark:text-emerald-400">
              View all
            </Link>
          }
        >
          {openInvoices.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">No open invoices.</p>
          ) : (
            <table className="w-full">
              <tbody>
                {openInvoices.map((invoice) => {
                  const overdue = invoice.dueDate < today;
                  return (
                    <tr key={invoice.id}>
                      <td className="td">
                        <Link href={`/invoices/${invoice.id}`} className="hover:underline">
                          {invoice.number}
                        </Link>
                      </td>
                      <td className="td">{invoice.customer.name}</td>
                      <td className={`td whitespace-nowrap ${overdue ? "text-red-600 dark:text-red-400" : "text-zinc-500 dark:text-zinc-400"}`}>
                        due {formatDate(invoice.dueDate)}
                      </td>
                      <td className="td text-right money">{formatMoney(invoice.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </div>
  );
}
