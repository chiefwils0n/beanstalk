import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "./db";
import { requireUser } from "./auth";

export const BUSINESS_COOKIE = "beanstalk_business";

/** Persists the active Transactions-page filter query string until cleared. */
export const TXN_FILTER_COOKIE = "beanstalk_txn_filter";

/** The business being worked on. Signed-in users only, like everything that reads the books. */
export async function getActiveBusiness() {
  await requireUser();
  const id = (await cookies()).get(BUSINESS_COOKIE)?.value;
  if (id) {
    const business = await prisma.business.findUnique({ where: { id } });
    if (business) return business;
  }
  return prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
}

/** Redirects to onboarding when no business exists yet. */
export async function requireBusiness() {
  const business = await getActiveBusiness();
  if (!business) redirect("/settings/businesses");
  return business;
}
