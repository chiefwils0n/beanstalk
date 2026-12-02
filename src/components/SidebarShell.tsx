"use client";

import { useState } from "react";
import { NavIcon } from "./NavIcon";
import { SIDEBAR_COOKIE } from "../lib/sidebar";

/**
 * The sidebar frame: full width with labels, or a narrow rail of icons.
 * Children hide their labels with `group-data-[collapsed=true]/sidebar:hidden`.
 */
export function SidebarShell({
  initialCollapsed,
  logo,
  children,
}: {
  initialCollapsed: boolean;
  logo: React.ReactNode;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  };

  return (
    <aside
      data-collapsed={collapsed}
      className="group/sidebar flex w-56 shrink-0 flex-col gap-4 border-r border-zinc-200 bg-white p-4 transition-[width,padding] duration-150 data-[collapsed=true]:w-14 data-[collapsed=true]:items-center data-[collapsed=true]:px-2 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex items-center justify-between gap-2 group-data-[collapsed=true]/sidebar:flex-col">
        {logo}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          title={collapsed ? undefined : "Collapse menu"}
          className="rail-item rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <NavIcon name={collapsed ? "expand" : "collapse"} />
          <span className="rail-only rail-label" aria-hidden>
            Expand menu
          </span>
        </button>
      </div>
      {children}
    </aside>
  );
}
