"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavIcon, type NavIconName } from "./NavIcon";

export type NavItem = [label: string, href: string, icon: NavIconName];

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-0.5">
      {items.map(([label, href, icon]) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            title={label}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors group-data-[collapsed=true]/sidebar:px-2 ${
              active
                ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <NavIcon name={icon} />
            <span className="group-data-[collapsed=true]/sidebar:sr-only">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
