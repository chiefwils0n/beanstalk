import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "./db";
import { assertSameBusiness, businessOf, type RecordKind, type References, type Role } from "./accessCore";
import { mayViewSensitive, requireUser } from "./auth";
import { maskTaxId } from "./taxId";

// What the signed-in user may do. Every page, action and API route asks here,
// through these helpers or requireBusiness() in business.ts. Access is read on
// each request, so a change takes effect on the person's next click.
//
// Someone with no access to a business is told its records don't exist.
// Someone without the role for a step is sent to the dashboard.

/** Null means everything: an owner, or anyone while logins are off. */
const roles = cache(async (): Promise<Map<string, Role> | null> => {
  const user = await requireUser();
  if (!user || user.owner) return null;
  const rows = await prisma.businessAccess.findMany({ where: { userId: user.id } });
  return new Map(rows.map((r) => [r.businessId, r.role as Role]));
});

export async function isOwner(): Promise<boolean> {
  return (await roles()) === null;
}

export async function canView(businessId: string): Promise<boolean> {
  const mine = await roles();
  return mine === null || mine.has(businessId);
}

export async function canEdit(businessId: string): Promise<boolean> {
  const mine = await roles();
  return mine === null || mine.get(businessId) === "bookkeeper";
}

const OWNER_PAGES = /^\/settings\/(backup|businesses|closing|users)\b/;
const EDIT_PAGES = /^\/(settings|reconcile)\b/;

/** Whether to offer a link. The page behind it checks for itself. */
export async function canOpen(businessId: string, href: string): Promise<boolean> {
  if (OWNER_PAGES.test(href)) return isOwner();
  return EDIT_PAGES.test(href) ? canEdit(businessId) : canView(businessId);
}

/** The business's own tax ID for a report heading: last four digits only, for viewers. */
export async function shownBusinessTaxId(business: { id: string; taxId: string | null }): Promise<string | null> {
  return business.taxId && !(await canEdit(business.id)) ? maskTaxId(business.taxId) : business.taxId;
}

/** A tax ID in full: bookkeepers and owners, after a recent code. */
export async function maySeeTaxIds(businessId: string): Promise<boolean> {
  return (await canEdit(businessId)) && (await mayViewSensitive());
}

/** The businesses this user can open. */
export const visibleBusinesses = cache(async () => {
  const mine = await roles();
  return prisma.business.findMany({
    where: mine === null ? undefined : { id: { in: [...mine.keys()] } },
    orderBy: { createdAt: "asc" },
  });
});

export async function requireOwner() {
  if (!(await isOwner())) redirect("/");
}

export async function requireView(businessId: string) {
  if (!(await canView(businessId))) notFound();
}

export async function requireEdit(businessId: string) {
  await requireView(businessId);
  if (!(await canEdit(businessId))) redirect("/");
}

/** For actions on one record: check the right to edit the business it belongs to, and return that business's id. */
export async function requireEditRecord(kind: RecordKind, id: string): Promise<string> {
  await requireUser();
  const businessId = await businessOf(prisma, kind, id);
  if (!businessId) notFound();
  await requireEdit(businessId);
  return businessId;
}

/** Refuse a form that points at another business's records. */
export async function checkReferences(businessId: string, refs: References) {
  await assertSameBusiness(prisma, businessId, refs);
}
