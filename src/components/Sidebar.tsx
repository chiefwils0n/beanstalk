import Link from "next/link";
import { cookies } from "next/headers";
import { prisma } from "../lib/db";
import { getActiveBusiness } from "../lib/business";
import { NavLinks, type NavItem } from "./NavLinks";
import { NavIcon } from "./NavIcon";
import { BusinessSwitcher } from "./BusinessSwitcher";
import { SidebarShell } from "./SidebarShell";
import { SIDEBAR_COOKIE } from "../lib/sidebar";
import { ThemeToggle } from "./theme";
import { authEnabled } from "../lib/auth";
import { logoutAction } from "../lib/actions";

const NAV_MAIN: NavItem[] = [
  ["Bills", "/bills", "bills"],
  ["Chart of Accounts", "/accounts", "accounts"],
  ["Contacts", "/contacts", "contacts"],
  ["Documents", "/documents", "documents"],
  ["Invoices", "/invoices", "invoices"],
  ["Loans", "/loans", "loans"],
  ["Reconcile", "/reconcile", "reconcile"],
  ["Reports", "/reports", "reports"],
  ["Transactions", "/transactions", "transactions"],
];

/** Hidden while the sidebar is collapsed to its icon rail. */
const WHEN_OPEN = "group-data-[collapsed=true]/sidebar:hidden";

export async function Sidebar() {
  const [businesses, active, cookieStore] = await Promise.all([
    prisma.business.findMany({ orderBy: { createdAt: "asc" } }),
    getActiveBusiness(),
    cookies(),
  ]);
  const collapsed = cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed";
  return (
    <SidebarShell
      initialCollapsed={collapsed}
      logo={
        <Link href="/" className="rail-item flex items-center gap-2 px-1 text-lg font-bold">
          <span className="text-emerald-700 dark:text-emerald-600">🌱</span>
          <span className={WHEN_OPEN}>Beanstalk</span>
          <span className="rail-only rail-label" aria-hidden>
            Dashboard
          </span>
        </Link>
      }
    >
      <div className={WHEN_OPEN}>
        <BusinessSwitcher
          businesses={businesses.map((b) => ({ id: b.id, name: b.name }))}
          activeId={active?.id ?? null}
        />
      </div>
      <div className="flex flex-col gap-0.5">
        <NavLinks items={[["Dashboard", "/", "dashboard"]]} />
        <hr className="my-2 border-zinc-200 dark:border-zinc-800" />
        <NavLinks items={NAV_MAIN} />
        <hr className="my-2 border-zinc-200 dark:border-zinc-800" />
        <NavLinks items={[["Settings", "/settings", "settings"]]} />
        <ThemeToggle />
      </div>
      <div className="mt-auto flex flex-col gap-2">
        {authEnabled() && (
          <form action={logoutAction}>
            <button className="rail-item btn btn-sm w-full justify-center">
              <NavIcon name="logout" className="rail-only" />
              <span className="rail-label">Log out</span>
            </button>
          </form>
        )}
      </div>
    </SidebarShell>
  );
}
