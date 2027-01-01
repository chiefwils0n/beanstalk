/**
 * Width for every report: 896px, which keeps labels close to their amounts.
 * A report with more columns opts out on its root element:
 * `data-report-width="wide"` (1152px) or `"full"` (the whole page).
 */
export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-4xl has-data-[report-width=full]:max-w-none has-data-[report-width=wide]:max-w-6xl">
      {children}
    </div>
  );
}
