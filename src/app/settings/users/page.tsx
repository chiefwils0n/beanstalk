import { AddUserForm, UserCard } from "../../../components/UserForms";
import { requireOwner } from "../../../lib/access";
import { authEnabled, requireVerified } from "../../../lib/auth";
import { prisma } from "../../../lib/db";
import { redirect } from "next/navigation";

const when = (date: Date) => date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

export default async function UsersPage() {
  await requireOwner();
  if (!(await authEnabled())) redirect("/settings/account"); // explains how to turn logins on
  const session = await requireVerified("/settings/users");

  const [users, businesses, events] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        access: true,
        sessions: { where: { pending: false }, orderBy: { lastSeenAt: "desc" }, take: 1, select: { lastSeenAt: true } },
      },
    }),
    prisma.business.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    prisma.userEvent.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
  ]);

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      {users.map((user) => (
        <UserCard
          key={user.id}
          self={user.id === session.userId}
          businesses={businesses}
          status={
            !user.totpEnabledAt
              ? user.setupExpiresAt && user.setupExpiresAt > new Date()
                ? `Setup not finished · link works until ${when(user.setupExpiresAt)}`
                : "Setup not finished · link expired"
              : user.sessions[0]
                ? `Last used ${when(user.sessions[0].lastSeenAt)}`
                : "Not signed in anywhere"
          }
          user={{
            id: user.id,
            name: user.name,
            email: user.email,
            owner: user.owner,
            ready: !!user.totpEnabledAt,
            roles: Object.fromEntries(user.access.map((a) => [a.businessId, a.role])),
          }}
        />
      ))}

      <div className="card flex flex-col gap-3">
        <h2 className="font-semibold">Add a person</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Viewers can look and export. Bookkeepers can also change the books and see full tax IDs. Owners can do
          everything, in every business.
        </p>
        <AddUserForm businesses={businesses} />
      </div>

      {events.length > 0 && (
        <div className="card">
          <h2 className="mb-2 font-semibold">Recent changes</h2>
          <ul className="text-sm">
            {events.map((event) => (
              <li key={event.id} className="border-t border-zinc-100 py-2 first:border-0 dark:border-zinc-800">
                {event.summary}
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  {when(event.createdAt)} · {event.actorName}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
