"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { AccessError, changeAccess, grantNewUser, isRole, removeUser, type Grant } from "./accessCore";
import { requireOwner } from "./access";
import { requireVerified } from "./auth";
import { createUser, normalizeEmail, resetUser } from "./authCore";
import { ensureAuthKey } from "./authKey";
import { prisma } from "./db";

// Managing who can sign in. Owners only, and only soon after entering a code.

const USERS = "/settings/users";
const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

export type UserFormState = { error?: string; done?: string; link?: { url: string; name: string; localOnly: boolean } };

/** The setup link, at the address the owner is using right now. */
async function setupLink(token: string, name: string): Promise<UserFormState> {
  const head = await headers();
  const host = head.get("x-forwarded-host") ?? head.get("host") ?? "localhost:3000";
  const proto = head.get("x-forwarded-proto")?.split(",")[0].trim() ?? "http";
  const localOnly = /^(localhost|127\.|\[::1\])/.test(host);
  return { link: { url: `${proto}://${host}/setup/${token}`, name, localOnly } };
}

async function readGrant(formData: FormData): Promise<Grant> {
  const businesses = await prisma.business.findMany({ select: { id: true } });
  const roles: Grant["roles"] = {};
  for (const { id } of businesses) {
    const role = text(formData, `role:${id}`);
    if (isRole(role)) roles[id] = role;
  }
  return { owner: text(formData, "level") === "owner", roles };
}

function problem(err: unknown): UserFormState {
  if (err instanceof AccessError) return { error: err.message };
  throw err;
}

export async function addUserAction(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  await requireOwner();
  const session = await requireVerified(USERS);
  const email = normalizeEmail(text(formData, "email"));
  const name = text(formData, "name");
  if (!/^\S+@\S+$/.test(email) || !name) return { error: "Enter a name and an email address." };
  const grant = await readGrant(formData);
  if (!grant.owner && Object.keys(grant.roles).length === 0) return { error: "Choose at least one business." };
  if (await prisma.user.findUnique({ where: { email } })) return { error: "That email already has a login." };
  ensureAuthKey();
  const token = await createUser(prisma, email, name);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await grantNewUser(prisma, session.user.name, user.id, grant);
  revalidatePath(USERS);
  return setupLink(token, name);
}

export async function changeAccessAction(userId: string, _prev: UserFormState, formData: FormData): Promise<UserFormState> {
  await requireOwner();
  const session = await requireVerified(USERS);
  try {
    await changeAccess(prisma, session.user.name, userId, await readGrant(formData));
  } catch (err) {
    return problem(err);
  }
  revalidatePath("/", "layout");
  return { done: "Saved." };
}

/** A new setup link: for an invitation that expired, or a lost phone or password. */
export async function newLinkAction(userId: string): Promise<UserFormState> {
  await requireOwner();
  const session = await requireVerified(USERS);
  // Your own would sign you out here, with the link gone from the screen.
  if (userId === session.userId) return { error: "You can't reset your own login from here." };
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const token = await resetUser(prisma, userId);
  await prisma.userEvent.create({ data: { actorName: session.user.name, summary: `Made a new setup link for ${user.name}` } });
  revalidatePath(USERS);
  return setupLink(token, user.name);
}

export async function removeUserAction(userId: string): Promise<UserFormState> {
  await requireOwner();
  const session = await requireVerified(USERS);
  if (userId === session.userId) return { error: "You can't remove yourself." };
  try {
    await removeUser(prisma, session.user.name, userId);
  } catch (err) {
    return problem(err);
  }
  revalidatePath(USERS);
  return {};
}
