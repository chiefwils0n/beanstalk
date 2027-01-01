import Link from "next/link";
import { requireBusiness } from "../../lib/business";
import { REPORT_SECTIONS, type ReportLink, type ReportSection } from "../../lib/reportCatalog";

// Literal class names so Tailwind keeps them.
const TONES: Record<ReportSection["tone"], { bar: string; chip: string; hover: string; box: string }> = {
  emerald: {
    bar: "border-l-emerald-500",
    chip: "hover:border-emerald-400 dark:hover:border-emerald-600",
    hover: "hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
    box: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  },
  indigo: {
    bar: "border-l-indigo-500",
    chip: "hover:border-indigo-400 dark:hover:border-indigo-600",
    hover: "hover:bg-indigo-50 dark:hover:bg-indigo-950/40",
    box: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  },
  amber: {
    bar: "border-l-amber-500",
    chip: "hover:border-amber-400 dark:hover:border-amber-600",
    hover: "hover:bg-amber-50 dark:hover:bg-amber-950/40",
    box: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  },
  rose: {
    bar: "border-l-rose-500",
    chip: "hover:border-rose-400 dark:hover:border-rose-600",
    hover: "hover:bg-rose-50 dark:hover:bg-rose-950/40",
    box: "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  },
};

function ReportRow({ report, hover }: { report: ReportLink; hover: string }) {
  return (
    <Link href={report.href} className={`block rounded-md px-2 py-1 ${hover}`}>
      <span className="block text-sm font-medium">{report.title}</span>
      <span className="block text-xs text-zinc-500 dark:text-zinc-400">{report.description}</span>
    </Link>
  );
}

export default async function ReportsPage() {
  await requireBusiness();
  return (
    <div className="flex max-w-4xl flex-col gap-3">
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
              {/* Focusable so the tooltip also works from the keyboard and on touch. */}
              <div tabIndex={0} aria-describedby={`${section.id}-tip`} className="group relative -ml-1 inline-block">
                <h2 id={`${section.id}-title`} className={`rounded-md px-4 py-1 text-base font-semibold ${tone.box}`}>
                  {section.title}
                </h2>
                <span
                  id={`${section.id}-tip`}
                  role="tooltip"
                  className="pointer-events-none invisible absolute top-full left-0 z-50 mt-1 w-max max-w-64 rounded-md bg-zinc-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity duration-100 group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100 lg:top-1/2 lg:left-full lg:mt-0 lg:ml-3 lg:max-w-none lg:-translate-y-1/2 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  {section.tagline}
                </span>
              </div>
            </div>

            <div className="mt-2 flex flex-col gap-2 pl-5">
              {section.groups.map((group, i) => (
                <div key={group.label ?? i}>
                  {group.label && (
                    <h3 className="mx-2 mb-1 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase dark:text-zinc-500">
                      <span className="inline-block border-b-2 border-red-500 pb-0.5">{group.label}</span>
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
