import Link from "next/link";
import type { PageWindow } from "../lib/paging";

/** "Page 2 of 5", with a button either side. Nothing when there's only one page. */
export function Pager({
  window: { page, pages },
  href,
  back = "← Newer",
  forward = "Older →",
}: {
  window: PageWindow;
  href: (page: number) => string;
  back?: string;
  forward?: string;
}) {
  if (pages <= 1) return null;
  const step = (to: number, label: string) =>
    to < 1 || to > pages ? (
      <span className="btn btn-sm pointer-events-none whitespace-nowrap opacity-40" aria-disabled="true">
        {label}
      </span>
    ) : (
      <Link href={href(to)} className="btn btn-sm whitespace-nowrap">
        {label}
      </Link>
    );
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-sm">
      {step(page - 1, back)}
      <span className="whitespace-nowrap">
        Page {page} of {pages}
      </span>
      {step(page + 1, forward)}
    </nav>
  );
}

/** "101–200 of 296 changes" */
export function PageCount({ window: { skip, size, total }, noun }: { window: PageWindow; noun: string }) {
  const n = (value: number) => value.toLocaleString("en-US");
  return (
    <p className="text-sm text-zinc-500 dark:text-zinc-400">
      {total > size ? `${n(skip + 1)}–${n(Math.min(skip + size, total))} of ` : ""}
      {n(total)} {noun}
      {total === 1 ? "" : "s"}
    </p>
  );
}
