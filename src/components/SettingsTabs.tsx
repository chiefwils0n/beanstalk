"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Who sees a tab. The pages check for themselves as well. */
export type SettingsLevel = "owner" | "editor" | "anyone";

// Alphabetical.
const TABS: [label: string, href: string, level: SettingsLevel][] = [
  ["Account", "/settings/account", "anyone"],
  ["Audit log", "/settings/audit", "anyone"],
  ["Backup", "/settings/backup", "owner"],
  ["Budget", "/settings/budget", "editor"],
  ["Businesses", "/settings/businesses", "owner"],
  ["Classes", "/settings/classes", "editor"],
  ["Closing date", "/settings/closing", "owner"],
  ["Contact types", "/settings/contact-types", "editor"],
  ["Fixed assets", "/settings/fixed-assets", "editor"],
  ["Import rules", "/settings/import-rules", "editor"],
  ["Partners", "/settings/partners", "editor"],
  ["Recurring", "/settings/recurring", "editor"],
  ["Tags", "/settings/tags", "editor"],
  ["Users", "/settings/users", "owner"],
];

export function SettingsTabs({ level }: { level: SettingsLevel }) {
  const pathname = usePathname();
  return (
    <nav className="mt-3 flex flex-wrap gap-1 border-b border-zinc-200 dark:border-zinc-800">
      {TABS.filter(([, , needs]) => needs === "anyone" || level === "owner" || needs === level).map(([label, href]) => {
        const active = pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            className={`-mb-px rounded-t-lg border-b-2 px-3 py-1.5 text-sm font-medium ${
              active
                ? "border-emerald-500 text-emerald-700 dark:text-emerald-400"
                : "border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
