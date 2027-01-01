import { prisma } from "./db";
import {
  profitAndLoss,
  profitAndLossByClass,
  balanceSheet,
  trialBalance,
  taxSummary,
  taxSummaryByState,
  form8825,
  mortgageInterest,
  partnerCapital,
  fixedAssetSchedule,
  type AccountNode,
  type ClassColumn,
  type ClassMatrixNode,
} from "./accounting";
import { parseDate, toDateInput, todayUTC } from "./money";
import { contactWithDescendants } from "./contacts";
import {
  budgetVsActual,
  cashFlowStatement,
  openBills,
  openInvoices,
  vendorPaymentTotals,
} from "./reports";
import { AGEING_BUCKETS, AGEING_LABELS, buildAgeing } from "./ageing";
import { monthsBetween, parseYearMonth, type BudgetRow } from "./budget";
import { default1099Threshold } from "./vendorPayments";
import type { CashFlowRow } from "./cashFlow";
import { auditExport } from "./auditQuery";
import { maskTaxId } from "./taxId";
import { openTaxId } from "./taxIdCrypto";
import { FORM_8825_REVISION } from "./form8825";

/** A stored tax ID in full for an export, or a marker when it can't be decrypted. */
function exportedTaxId(stored: string | null, mask: boolean): string {
  const { value, locked } = openTaxId(stored);
  if (mask) return maskTaxId(value);
  return locked ? "[encrypted - key unavailable]" : (value ?? "");
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function toCsv(rows: (string | number)[][]): string {
  return rows
    .map((row) =>
      row.map((cell) => (typeof cell === "number" ? (cell / 100).toFixed(2) : csvEscape(cell))).join(",")
    )
    .join("\n");
}

function treeRows(nodes: AccountNode[], depth = 0): (string | number)[][] {
  const out: (string | number)[][] = [];
  for (const node of nodes) {
    if (node.total === 0 && node.children.length === 0) continue;
    out.push([`${"  ".repeat(depth)}${node.account.name}`, node.children.length ? node.own : node.total]);
    out.push(...treeRows(node.children, depth + 1));
    if (node.children.length) out.push([`${"  ".repeat(depth)}Total ${node.account.name}`, node.total]);
  }
  return out;
}

export type ReportCsv = { filename: string; csv: string } | { error: string };

/**
 * Build one report's CSV. `params` are the same query parameters the
 * /api/export route takes (report, from, to, year, …).
 */
export async function reportCsv(
  business: { id: string; name: string },
  params: URLSearchParams,
  { maskTaxIds = false }: { maskTaxIds?: boolean } = {}
): Promise<ReportCsv> {
  const report = params.get("report");
  const today = todayUTC();
  // Budget vs. actual passes months (yyyy-mm) in from/to, not dates.
  const monthly = report === "budget-vs-actual";
  const from = !monthly && params.get("from") ? parseDate(params.get("from")!) : undefined;
  const to = !monthly && params.get("to") ? parseDate(params.get("to")!) : today;
  const fromLabel = from ? toDateInput(from) : "all-time";
  const classId = params.get("class") || undefined;

  let rows: (string | number)[][] = [];
  let filename = "report.csv";
  let prefix = "";

  switch (report) {
    case "audit-log": {
      filename = `audit-log_${toDateInput(today)}.csv`;
      rows = await auditExport(business.id);
      prefix = "\uFEFF"; // tells Excel the file is UTF-8, for the arrows between old and new values
      break;
    }
    case "profit-loss": {
      const data = await profitAndLoss(business.id, from, to, classId);
      filename = `profit-loss_${fromLabel}_${toDateInput(to)}.csv`;
      rows = [
        [`Profit & Loss — ${business.name}`, ""],
        [`${fromLabel} to ${toDateInput(to)}`, ""],
        ["Income", ""],
        ...treeRows(data.income),
        ["Total income", data.totalIncome],
        ["Expenses", ""],
        ...treeRows(data.expenses),
        ["Total expenses", data.totalExpenses],
        ["Net income", data.netIncome],
      ];
      break;
    }
    case "profit-loss-by-class": {
      const data = await profitAndLossByClass(business.id, from, to);
      const cols: ClassColumn[] = data.columns;
      const matrixRows = (nodes: ClassMatrixNode[], depth = 0): (string | number)[][] => {
        const out: (string | number)[][] = [];
        for (const node of nodes) {
          const indent = "  ".repeat(depth);
          out.push([
            `${indent}${node.account.name}`,
            ...cols.map((c) => node.own[c.key]),
            cols.reduce((s, c) => s + node.own[c.key], 0),
          ]);
          out.push(...matrixRows(node.children, depth + 1));
          if (node.children.length) {
            out.push([`${indent}Total ${node.account.name}`, ...cols.map((c) => node.values[c.key]), node.total]);
          }
        }
        return out;
      };
      const totalRow = (label: string, totals: Record<string, number>, grand: number): (string | number)[] => [
        label,
        ...cols.map((c) => totals[c.key]),
        grand,
      ];
      filename = `profit-loss-by-class_${fromLabel}_${toDateInput(to)}.csv`;
      rows = [
        [`Profit & Loss by Class — ${business.name}`],
        [`${fromLabel} to ${toDateInput(to)}`],
        ["Account", ...cols.map((c) => c.name), "Total"],
        ["Income"],
        ...matrixRows(data.income),
        totalRow("Total income", data.incomeTotals, data.totalIncome),
        ["Expenses"],
        ...matrixRows(data.expenses),
        totalRow("Total expenses", data.expenseTotals, data.totalExpenses),
        totalRow("Net income", data.netTotals, data.netIncome),
      ];
      break;
    }
    case "balance-sheet": {
      const asOf = params.get("asOf") ? parseDate(params.get("asOf")!) : today;
      const data = await balanceSheet(business.id, asOf);
      filename = `balance-sheet_${toDateInput(asOf)}.csv`;
      rows = [
        [`Balance Sheet — ${business.name}`, ""],
        [`As of ${toDateInput(asOf)}`, ""],
        ["Assets", ""],
        ...treeRows(data.assets),
        ["Total assets", data.totalAssets],
        ["Liabilities", ""],
        ...treeRows(data.liabilities),
        ["Total liabilities", data.totalLiabilities],
        ["Equity", ""],
        ...treeRows(data.equity),
        ["Net income to date", data.netIncome],
        ["Total equity", data.totalEquity],
      ];
      break;
    }
    case "trial-balance": {
      const tbFrom = params.get("from") ? parseDate(params.get("from")!) : undefined;
      const tbTo = params.get("to") ? parseDate(params.get("to")!) : undefined;
      const data = await trialBalance(business.id, tbFrom, tbTo);
      filename = "trial-balance.csv";
      rows = [
        ["Account", "Debit", "Credit"],
        ...data.rows.map((row): (string | number)[] => [
          `${row.account.code ? row.account.code + " " : ""}${row.account.name}`,
          row.debit,
          row.credit,
        ]),
        ["Totals", data.totalDebit, data.totalCredit],
      ];
      break;
    }
    case "general-ledger": {
      const accountId = params.get("account") || undefined;
      const contactParam = params.get("contact") || undefined;
      const lines = await prisma.journalLine.findMany({
        where: {
          accountId,
          classId,
          contactId: contactParam
            ? { in: await contactWithDescendants(business.id, contactParam) }
            : undefined,
          entry: { businessId: business.id, status: "POSTED", date: { gte: from, lte: to } },
        },
        include: { entry: true, account: true, class: true, contact: true },
        orderBy: [{ entry: { date: "asc" } }],
      });
      filename = `general-ledger_${fromLabel}_${toDateInput(to)}.csv`;
      rows = [
        ["Date", "Account", "Memo", "Reference", "Name", "Class", "Debit", "Credit"],
        ...lines.map((line): (string | number)[] => [
          toDateInput(line.entry.date),
          line.account.name,
          line.description || line.entry.memo,
          line.entry.reference ?? "",
          line.contact?.name ?? "",
          line.class?.name ?? "",
          line.debit,
          line.credit,
        ]),
      ];
      break;
    }
    case "tax-summary": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await taxSummary(business.id, year);
      filename = `tax-summary_${year}.csv`;
      rows = [
        [`Tax Summary ${year} — ${business.name}`, ""],
        ["Income", ""],
        ...data.incomeGroups.flatMap((group): (string | number)[][] => [
          [group.taxLine, group.total],
          ...group.accounts.map((a): (string | number)[] => [`  ${a.account.name}`, a.amount]),
        ]),
        ["Total income", data.totalIncome],
        ["Expenses", ""],
        ...data.expenseGroups.flatMap((group): (string | number)[][] => [
          [group.taxLine, group.total],
          ...group.accounts.map((a): (string | number)[] => [`  ${a.account.name}`, a.amount]),
        ]),
        ["Total expenses", data.totalExpenses],
        ["Net profit", data.netProfit],
      ];
      break;
    }
    case "tax-summary-by-state": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await taxSummaryByState(
        business.id,
        year,
        params.get("allocate") === "income" ? "income" : "none"
      );
      const cols = data.columns;
      const groupRows = (groups: typeof data.incomeGroups): (string | number)[][] =>
        groups.flatMap((group): (string | number)[][] => [
          [group.taxLine, ...cols.map((c) => group.values[c.key]), group.total],
          ...group.accounts.map((a): (string | number)[] => [
            `  ${a.account.name}`,
            ...cols.map((c) => a.values[c.key]),
            a.total,
          ]),
        ]);
      const totalRow = (label: string, totals: Record<string, number>, grand: number): (string | number)[] => [
        label,
        ...cols.map((c) => totals[c.key]),
        grand,
      ];
      filename = `tax-summary-by-state_${year}.csv`;
      rows = [
        [`Tax Summary by State ${year} — ${business.name}`],
        ...(data.allocated
          ? [
              [
                `No-state activity spread by share of income: ${cols
                  .map((c) => `${c.label} ${(data.shares[c.key] * 100).toFixed(1)}%`)
                  .join("; ")}`,
              ],
            ]
          : []),
        ["Tax line", ...cols.map((c) => c.label), "Total"],
        ["Classes", ...cols.map((c) => c.sources.join("; ")), ""],
        ["Income"],
        ...groupRows(data.incomeGroups),
        totalRow("Total income", data.incomeTotals, data.totalIncome),
        ["Expenses"],
        ...groupRows(data.expenseGroups),
        totalRow("Total expenses", data.expenseTotals, data.totalExpenses),
        totalRow("Net profit", data.netTotals, data.netProfit),
      ];
      break;
    }
    case "form-8825": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await form8825(business.id, year);
      const cols = data.columns;
      type Row = (string | number)[];
      const amounts = (values: Record<string, number>, total: number): Row => [
        ...cols.map((c) => values[c.key]),
        total,
      ];
      const detail = (accounts: { account: { name: string }; values: Record<string, number>; total: number }[]): Row[] =>
        accounts.map((a): Row => ["", `  ${a.account.name}`, ...amounts(a.values, a.total)]);
      const formRows = (formLines: typeof data.expenseLines): Row[] =>
        formLines.flatMap((l): Row[] => [[l.line, l.label, ...amounts(l.values, l.total)], ...detail(l.accounts)]);
      const otherRows = (groups: typeof data.other.expenseGroups): Row[] =>
        groups.flatMap((g): Row[] => [["", g.taxLine, ...amounts(g.values, g.total)], ...detail(g.accounts)]);
      filename = `form-8825_${year}.csv`;
      rows = [
        [`Form 8825 View ${year} — ${business.name}`],
        [`Line numbers follow Form 8825 (${FORM_8825_REVISION})`],
        ["Line", "Description", ...cols.map((c) => c.name), "Total"],
        ["", "Rental real estate income"],
        ...formRows(data.incomeLines),
        ["2c", "Total rental real estate income", ...amounts(data.incomeTotals, data.totalIncome)],
        ["", "Rental real estate expenses"],
        ...formRows(data.expenseLines),
        ["18", "Total rental real estate expenses", ...amounts(data.expenseTotals, data.totalExpenses)],
        ["19", "Income or (loss) from each property", ...amounts(data.netTotals, data.net)],
        ...(data.other.hasActivity
          ? ([
              ["", "Not on Form 8825 — other income"],
              ...otherRows(data.other.incomeGroups),
              ["", "Not on Form 8825 — other expenses"],
              ...otherRows(data.other.expenseGroups),
              ["", "Net of activity not on Form 8825", ...amounts(data.other.netTotals, data.other.net)],
            ] as Row[])
          : []),
        ["", "Net income (all activity)", ...amounts(data.overallNetTotals, data.overallNet)],
      ];
      break;
    }
    case "mortgage-interest": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await mortgageInterest(business.id, year);
      filename = `mortgage-interest_${year}.csv`;
      rows = [
        [`Mortgage Interest by Property ${year} — ${business.name}`],
        ["Loan", "Class", "Lender", "Payments", "Interest paid", "Principal paid", "Balance at Dec 31"],
        ...data.loans.map((l): (string | number)[] => [
          l.name,
          l.classes.join("; "),
          l.lender ?? "",
          String(l.payments),
          l.interest,
          l.principal,
          l.endingBalance,
        ]),
        ["Total from loan payments", "", "", "", data.trackerTotal, data.principalTotal, ""],
        [],
        ["Ledger interest expense by class", "Amount"],
        ...data.ledgerRows.map((r): (string | number)[] => [r.name, r.amount]),
        ["Total in the ledger", data.ledgerTotal],
        ["Ledger minus loan payments", data.difference],
      ];
      break;
    }
    case "partner-capital": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await partnerCapital(business.id, year);
      const line = (label: string, key: "beginning" | "contributions" | "income" | "distributions" | "ending"): (string | number)[] => [
        label,
        ...data.rows.map((r) => r[key]),
        data.totals[key],
      ];
      filename = `partner-capital_${year}.csv`;
      rows = [
        [`Partner Capital ${year} (book basis) — ${business.name}`],
        ["", ...data.rows.map((r) => r.partner.name), "Total"],
        ["Ownership", ...data.rows.map((r) => `${(r.share * 100).toFixed(2)}%`), ""],
        line(`Capital at ${year}-01-01`, "beginning"),
        line("Contributions", "contributions"),
        line("Share of net income (loss)", "income"),
        line("Distributions and withdrawals", "distributions"),
        line(`Capital at ${year}-12-31`, "ending"),
        ["Total equity per balance sheet", ...data.rows.map(() => ""), data.balanceSheetEquity],
      ];
      break;
    }
    case "fixed-assets": {
      const year = Number(params.get("year") ?? today.getUTCFullYear() - 1);
      const data = await fixedAssetSchedule(business.id, year);
      filename = `fixed-assets_${year}.csv`;
      rows = [
        [`Fixed Assets & Depreciation ${year} (straight-line) — ${business.name}`],
        ["Class", "Asset", "Category", "In service", "Life (years)", "Convention", "Disposed", "Cost", "Prior depreciation", `${year} depreciation`, "Net book value"],
        ...data.groups.flatMap((g): (string | number)[][] => [
          ...g.rows.map((r): (string | number)[] => [
            g.name,
            r.asset.name,
            r.asset.category,
            toDateInput(r.asset.placedInService),
            String(r.asset.lifeYears),
            r.asset.convention,
            r.asset.disposedAt ? toDateInput(r.asset.disposedAt) : "",
            r.asset.cost,
            r.prior,
            r.current,
            r.netBookValue,
          ]),
          [g.name, "Total schedule", "", "", "", "", "", g.cost, g.prior, g.current, g.netBookValue],
          [g.name, "Depreciation expense in the ledger", "", "", "", "", "", "", "", g.ledger, ""],
        ]),
        ["All", "Total schedule", "", "", "", "", "", data.totals.cost, data.totals.prior, data.totals.current, data.totals.netBookValue],
        ["All", "Depreciation expense in the ledger", "", "", "", "", "", "", "", data.totals.ledger, ""],
      ];
      break;
    }
    case "cash-flow": {
      const data = await cashFlowStatement(business.id, from, to);
      const lines = (list: CashFlowRow[]) =>
        list.map((r): (string | number)[] => [`  ${r.code ? r.code + " " : ""}${r.name}`, r.amount]);
      filename = `cash-flow_${fromLabel}_${toDateInput(to)}.csv`;
      rows = [
        [`Cash Flow Statement — ${business.name}`, ""],
        [`${fromLabel} to ${toDateInput(to)}`, ""],
        ["Operating activities", ""],
        ["  Net income", data.netIncome],
        ...lines(data.adjustments),
        ["Cash from operating activities", data.operating],
        ["Investing activities", ""],
        ...lines(data.investingRows),
        ["Cash from investing activities", data.investing],
        ["Financing activities", ""],
        ...lines(data.financingRows),
        ["Cash from financing activities", data.financing],
        ["Net change in cash", data.netChange],
        ["Cash at start of period", data.cashStart],
        ["Cash at end of period", data.cashEnd],
      ];
      break;
    }
    case "receivables-ageing":
    case "payables-ageing": {
      const receivables = report === "receivables-ageing";
      const asOf = params.get("asOf") ? parseDate(params.get("asOf")!) : today;
      const docs = receivables ? await openInvoices(business.id, asOf) : await openBills(business.id, asOf);
      const data = buildAgeing(docs, asOf);
      filename = `${report}_${toDateInput(asOf)}.csv`;
      rows = [
        [`${receivables ? "Receivables" : "Payables"} Ageing — ${business.name}`],
        [`As of ${toDateInput(asOf)}`],
        [
          receivables ? "Customer" : "Vendor",
          receivables ? "Invoice" : "Bill",
          "Date",
          "Due",
          "Days late",
          ...AGEING_BUCKETS.map((b) => AGEING_LABELS[b]),
          "Total",
        ],
        ...data.groups.flatMap((group) =>
          group.docs.map((doc): (string | number)[] => [
            group.contactName,
            doc.label,
            toDateInput(doc.date),
            toDateInput(doc.dueDate),
            String(doc.daysPastDue),
            ...AGEING_BUCKETS.map((b) => (doc.bucket === b ? doc.open : "")),
            doc.open,
          ])
        ),
        ["Total", "", "", "", "", ...AGEING_BUCKETS.map((b) => data.totals[b]), data.total],
      ];
      break;
    }
    case "vendor-payments": {
      const year = Number(params.get("year") ?? today.getUTCFullYear());
      const thresholdParam = Number(params.get("threshold"));
      const threshold =
        Number.isFinite(thresholdParam) && thresholdParam > 0
          ? Math.round(thresholdParam * 100)
          : default1099Threshold(year);
      const type = params.get("type") || "";
      const data = await vendorPaymentTotals(business.id, year);
      filename = `vendor-payments_${year}.csv`;
      rows = [
        [`1099 Vendor Payments ${year} — ${business.name}`],
        ["Contact", "Type", "Tax ID", "Address", "City", "State", "Zip", "Email", `Paid in ${year}`, "At or over threshold"],
        ...data.rows
          .filter((r) => !type || (r.typeName ?? "No type") === type)
          .map((r): (string | number)[] => [
            r.contact.name,
            r.typeName ?? "",
            exportedTaxId(r.contact.taxId, maskTaxIds),
            r.contact.address ?? "",
            r.contact.city ?? "",
            r.contact.state ?? "",
            r.contact.zip ?? "",
            r.contact.email ?? "",
            r.paid,
            r.paid >= threshold ? "Yes" : "No",
          ]),
      ];
      break;
    }
    case "budget-vs-actual": {
      const toMonth = parseYearMonth(params.get("to") ?? undefined) ?? {
        year: today.getUTCFullYear(),
        month: today.getUTCMonth() + 1,
      };
      const fromMonth = parseYearMonth(params.get("from") ?? undefined) ?? { year: toMonth.year, month: 1 };
      const data = await budgetVsActual(business.id, monthsBetween(fromMonth, toMonth));
      if (!data) return { error: "Invalid month range" };
      const line = (label: string, r: BudgetRow): (string | number)[] => [
        label,
        r.actual,
        r.budget,
        r.variance,
        r.percent === null ? "" : `${r.percent}%`,
      ];
      const accountLine = (r: BudgetRow) => line(`  ${r.account.code ? r.account.code + " " : ""}${r.account.name}`, r);
      filename = `budget-vs-actual_${toDateInput(data.from)}_${toDateInput(data.to)}.csv`;
      rows = [
        [`Budget vs. Actual — ${business.name}`],
        [`${toDateInput(data.from)} to ${toDateInput(data.to)}`],
        ["Account", "Actual", "Budget", "Over / (under)", "% of budget"],
        ["Income"],
        ...data.income.map(accountLine),
        line("Total income", data.totalIncome),
        ["Expenses"],
        ...data.expenses.map(accountLine),
        line("Total expenses", data.totalExpenses),
        line("Net income", data.net),
      ];
      break;
    }
    default:
      return { error: "Unknown report" };
  }

  return { filename, csv: prefix + toCsv(rows) };
}
