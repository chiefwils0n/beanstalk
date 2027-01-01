// The Reports page, as data: sections → (optional) sub-groups → reports.
// To add a report, add one entry here; the page lays itself out from this.

export type ReportLink = { href: string; title: string; description: string };
export type ReportGroup = { label?: string; reports: ReportLink[] };
export type ReportSection = {
  id: string;
  title: string;
  /** Shown as a tooltip on the section title. */
  tagline: string;
  /** Accent colour, matching the palette used in the report tables. */
  tone: "emerald" | "indigo" | "amber" | "rose";
  groups: ReportGroup[];
};

export const REPORT_SECTIONS: ReportSection[] = [
  {
    id: "statements",
    title: "Financial statements",
    tagline: "How the business is doing and where it stands.",
    tone: "emerald",
    groups: [
      {
        reports: [
          { href: "/reports/profit-loss", title: "Profit & Loss", description: "Income, expenses and net income for a period." },
          { href: "/reports/profit-loss-by-class", title: "Profit & Loss by Class", description: "The same, with each class side by side." },
          { href: "/reports/balance-sheet", title: "Balance Sheet", description: "Assets, liabilities and equity as of a date." },
          { href: "/reports/cash-flow", title: "Cash Flow Statement", description: "Where cash came from and where it went." },
        ],
      },
    ],
  },
  {
    id: "ledger",
    title: "Ledger detail",
    tagline: "The transactions behind the statements.",
    tone: "indigo",
    groups: [
      {
        reports: [
          { href: "/reports/general-ledger", title: "General Ledger", description: "Every posted line, by account, class, contact and date." },
          { href: "/reports/trial-balance", title: "Trial Balance", description: "Debit and credit totals per account — proof the books balance." },
        ],
      },
    ],
  },
  {
    id: "money-in-out",
    title: "Receivables, payables & budget",
    tagline: "Who owes you, who you owe, and how you're tracking to plan.",
    tone: "amber",
    groups: [
      {
        reports: [
          { href: "/reports/receivables-ageing", title: "Receivables Ageing", description: "Unpaid invoices by customer and how overdue they are." },
          { href: "/reports/payables-ageing", title: "Payables Ageing", description: "Unpaid bills by vendor and how overdue they are." },
          { href: "/reports/budget-vs-actual", title: "Budget vs. Actual", description: "Income and expenses against your monthly budget." },
        ],
      },
    ],
  },
  {
    id: "tax",
    title: "Tax reports",
    tagline: "Everything for year-end filing, in the order you'd use it.",
    tone: "rose",
    groups: [
      {
        label: "Start here",
        reports: [
          { href: "/reports/tax-readiness", title: "Tax Readiness Check", description: "Find gaps in the books before you file." },
          { href: "/reports/tax-packet", title: "Year-End Tax Packet", description: "Every tax-time report for a year in one download." },
        ],
      },
      {
        label: "Return worksheets",
        reports: [
          { href: "/reports/tax-summary", title: "Tax Summary", description: "Income and deductions grouped by tax line." },
          { href: "/reports/tax-summary-by-state", title: "Tax Summary by State", description: "The tax summary with a column per state." },
          { href: "/reports/form-8825", title: "Form 8825 View", description: "Rental income and expenses per property, in form order." },
          { href: "/reports/partner-capital", title: "Partner Capital", description: "Each partner's capital for the year, start to end." },
          { href: "/reports/fixed-assets", title: "Fixed Assets & Depreciation", description: "Depreciation schedule by class, checked against the ledger." },
          { href: "/reports/mortgage-interest", title: "Mortgage Interest by Property", description: "Interest and principal paid on each loan." },
        ],
      },
      {
        label: "1099s you issue",
        reports: [
          { href: "/reports/vendor-payments", title: "1099 Vendor Payments", description: "Cash paid to each vendor, flagged at the 1099 threshold." },
          { href: "/reports/form-1099-int", title: "Form 1099-INT", description: "Interest paid to each payee, with a filled-in form." },
        ],
      },
    ],
  },
];

export const ALL_REPORTS: ReportLink[] = REPORT_SECTIONS.flatMap((s) => s.groups.flatMap((g) => g.reports));
