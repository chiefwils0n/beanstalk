import Link from "next/link";
import { cookies } from "next/headers";
import { getActiveBusiness } from "../lib/business";
import { NavLinks, type NavItem } from "./NavLinks";
import { NavIcon } from "./NavIcon";
import { BusinessSwitcher } from "./BusinessSwitcher";
import { SidebarShell } from "./SidebarShell";
import { SIDEBAR_COOKIE } from "../lib/sidebar";
import { ThemeToggle } from "./theme";
import { currentSession } from "../lib/auth";
import { canEdit, visibleBusinesses } from "../lib/access";
import { logoutAction } from "../lib/authActions";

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
  const session = await currentSession();
  const [businesses, active, cookieStore] = await Promise.all([
    visibleBusinesses(),
    getActiveBusiness(),
    cookies(),
  ]);
  const collapsed = cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const mayEdit = !!active && (await canEdit(active.id));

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
        <NavLinks items={mayEdit ? NAV_MAIN : NAV_MAIN.filter(([, href]) => href !== "/reconcile")} />
        <hr className="my-2 border-zinc-200 dark:border-zinc-800" />
        <NavLinks items={[["Settings", "/settings", "settings"]]} />
        <ThemeToggle />
      </div>
      <div className="flex flex-col gap-2">
        {session && (
          <form action={logoutAction} className="flex flex-col gap-2">
            <p className={`truncate px-1 text-xs text-zinc-500 dark:text-zinc-400 ${WHEN_OPEN}`}>{session.user.name}</p>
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
