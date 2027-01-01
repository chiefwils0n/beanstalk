import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isOwner, requireEdit, visibleBusinesses } from "./access";

export const BUSINESS_COOKIE = "beanstalk_business";

/** Persists the active Transactions-page filter query string until cleared. */
export const TXN_FILTER_COOKIE = "beanstalk_txn_filter";

/** The business being worked on, out of those the signed-in user can open. */
export async function getActiveBusiness() {
  const businesses = await visibleBusinesses();
  const id = (await cookies()).get(BUSINESS_COOKIE)?.value;
  return businesses.find((b) => b.id === id) ?? businesses[0] ?? null;
}

/** For looking: redirects when there's no business to show yet. */
export async function requireBusiness() {
  const business = await getActiveBusiness();
  if (!business) redirect((await isOwner()) ? "/settings/businesses" : "/settings/account");
  return business;
}

/** For changing things, and the pages that do: owners and bookkeepers only. */
export async function requireEditableBusiness() {
  const business = await requireBusiness();
  await requireEdit(business.id);
  return business;
}
