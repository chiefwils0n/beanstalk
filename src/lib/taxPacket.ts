/** The reports bundled into the year-end tax packet, in order. */
export function taxPacketReports(year: number): { title: string; file: string; page: string; query: string }[] {
  const range = `from=${year}-01-01&to=${year}-12-31`;
  return [
    { title: "Trial Balance", file: "01-trial-balance", page: `/reports/trial-balance?${range}`, query: `report=trial-balance&${range}` },
    { title: "Profit & Loss", file: "02-profit-loss", page: `/reports/profit-loss?${range}`, query: `report=profit-loss&${range}` },
    { title: "Profit & Loss by Class", file: "03-profit-loss-by-class", page: `/reports/profit-loss-by-class?${range}`, query: `report=profit-loss-by-class&${range}` },
    { title: "Balance Sheet at December 31", file: "04-balance-sheet", page: `/reports/balance-sheet?asOf=${year}-12-31`, query: `report=balance-sheet&asOf=${year}-12-31` },
    { title: "Tax Summary", file: "05-tax-summary", page: `/reports/tax-summary?year=${year}`, query: `report=tax-summary&year=${year}` },
    { title: "Tax Summary by State", file: "06-tax-summary-by-state", page: `/reports/tax-summary-by-state?year=${year}`, query: `report=tax-summary-by-state&year=${year}` },
    { title: "Form 8825 View", file: "07-form-8825", page: `/reports/form-8825?year=${year}`, query: `report=form-8825&year=${year}` },
    { title: "Mortgage Interest by Property", file: "08-mortgage-interest", page: `/reports/mortgage-interest?year=${year}`, query: `report=mortgage-interest&year=${year}` },
    { title: "Fixed Assets & Depreciation", file: "09-fixed-assets", page: `/reports/fixed-assets?year=${year}`, query: `report=fixed-assets&year=${year}` },
    { title: "Partner Capital", file: "10-partner-capital", page: `/reports/partner-capital?year=${year}`, query: `report=partner-capital&year=${year}` },
    { title: "1099 Vendor Payments", file: "11-vendor-payments", page: `/reports/vendor-payments?year=${year}`, query: `report=vendor-payments&year=${year}` },
    { title: "General Ledger", file: "12-general-ledger", page: `/reports/general-ledger?${range}`, query: `report=general-ledger&${range}` },
  ];
}
