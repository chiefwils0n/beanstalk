import Link from "next/link";
import { requireBusiness } from "../../lib/business";
import { REPORT_SECTIONS, type ReportLink, type ReportSection } from "../../lib/reportCatalog";

// Literal class names so Tailwind keeps them.
const TONES: Record<ReportSection["tone"], { bar: string; chip: string; hover: string; pill: string }> = {
  emerald: {
    bar: "border-l-emerald-500",
    chip: "hover:border-emerald-400 dark:hover:border-emerald-600",
    hover: "hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200",
  },
  indigo: {
    bar: "border-l-indigo-500",
    chip: "hover:border-indigo-400 dark:hover:border-indigo-600",
    hover: "hover:bg-indigo-50 dark:hover:bg-indigo-950/40",
    pill: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200",
  },
  amber: {
    bar: "border-l-amber-500",
    chip: "hover:border-amber-400 dark:hover:border-amber-600",
    hover: "hover:bg-amber-50 dark:hover:bg-amber-950/40",
    pill: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200",
  },
  rose: {
    bar: "border-l-rose-500",
    chip: "hover:border-rose-400 dark:hover:border-rose-600",
    hover: "hover:bg-rose-50 dark:hover:bg-rose-950/40",
    pill: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200",
  },
};

function ReportRow({ report, hover }: { report: ReportLink; hover: string }) {
  return (
    <Link href={report.href} className={`group flex items-start justify-between gap-2 rounded-md px-2 py-1 ${hover}`}>
      <span>
        <span className="block text-sm font-medium">{report.title}</span>
        <span className="block text-xs text-zinc-500 dark:text-zinc-400">{report.description}</span>
      </span>
      <span aria-hidden className="mt-0.5 text-zinc-300 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-500 dark:text-zinc-600">
        →
      </span>
    </Link>
  );
}

export default async function ReportsPage() {
  await requireBusiness();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="page-title">Reports</h1>
        <nav aria-label="Report sections" className="flex flex-wrap gap-2">
          {REPORT_SECTIONS.map((section) => (
            <a key={section.id} href={`#${section.id}`} className={`btn btn-sm ${TONES[section.tone].chip}`}>
              {section.title}
            </a>
          ))}
        </nav>
      </div>

      {REPORT_SECTIONS.map((section) => {
        const tone = TONES[section.tone];
        return (
          <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className={`card scroll-mt-4 border-l-4 px-3 py-3 ${tone.bar}`}>
            <div className="px-2">
              <h2 id={`${section.id}-title`} className={`inline-block rounded-full border px-3 py-0.5 text-sm font-semibold ${tone.pill}`}>
                {section.title}
              </h2>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{section.tagline}</p>
            </div>

            <div className="mt-1.5 flex flex-col gap-2">
              {section.groups.map((group, i) => (
                <div key={group.label ?? i}>
                  {group.label && (
                    <h3 className="px-2 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase dark:text-zinc-500">
                      {group.label}
                    </h3>
                  )}
                  <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
                    {group.reports.map((report) => (
                      <ReportRow key={report.href} report={report} hover={tone.hover} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
