// Small outline icons for the sidebar, drawn inline so there is nothing to load.

export type NavIconName =
  | "dashboard"
  | "bills"
  | "accounts"
  | "contacts"
  | "documents"
  | "invoices"
  | "loans"
  | "reconcile"
  | "reports"
  | "transactions"
  | "settings"
  | "logout"
  | "sun"
  | "moon"
  | "collapse"
  | "expand";

const PATHS: Record<NavIconName, string[]> = {
  dashboard: ["M3 3h6v6H3z", "M11 3h6v4h-6z", "M11 9h6v8h-6z", "M3 11h6v6H3z"],
  bills: ["M5 2.5h10v15l-2.5-1.5L10 17.5 7.5 16 5 17.5z", "M8 7h4", "M8 10h4"],
  accounts: ["M4 5h.01", "M7 5h9", "M4 10h.01", "M7 10h9", "M4 15h.01", "M7 15h9"],
  contacts: ["M10 10a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z", "M3.5 17a6.5 6.5 0 0 1 13 0"],
  documents: ["M5 2.5h6l4 4v11H5z", "M11 2.5v4h4"],
  invoices: ["M5 2.5h6l4 4v11H5z", "M11 2.5v4h4", "M7.5 10.5h5", "M7.5 13.5h5"],
  loans: ["M2.5 8 10 3l7.5 5z", "M4.5 8v6.5", "M8 8v6.5", "M12 8v6.5", "M15.5 8v6.5", "M2.5 17h15"],
  reconcile: ["M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z", "m6.5 10 2.5 2.5 4.5-5"],
  reports: ["M3 17h14", "M5.5 17V10", "M10 17V4", "M14.5 17v-5"],
  transactions: ["M3 7h13", "m13 4 3 3-3 3", "M17 13H4", "m7 10-3 3 3 3"],
  settings: ["M3 5h8", "M15 5h2", "M13 3v4", "M3 10h2", "M9 10h8", "M7 8v4", "M3 15h8", "M15 15h2", "M13 13v4"],
  logout: ["M8 3H4v14h4", "M8 10h9", "m14 7 3 3-3 3"],
  sun: [
    "M10 13.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
    "M10 2v2",
    "M10 16v2",
    "M2 10h2",
    "M16 10h2",
    "m4.3 4.3 1.4 1.4",
    "m14.3 14.3 1.4 1.4",
    "m4.3 15.7 1.4-1.4",
    "m14.3 5.7 1.4-1.4",
  ],
  moon: ["M16.5 12.5A7 7 0 0 1 7.5 3.5a7 7 0 1 0 9 9z"],
  collapse: ["M3 3h14v14H3z", "M8 3v14", "m14 8-2 2 2 2"],
  expand: ["M3 3h14v14H3z", "M8 3v14", "m12 8 2 2-2 2"],
};

export function NavIcon({ name, className = "" }: { name: NavIconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
