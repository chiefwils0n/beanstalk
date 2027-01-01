import Link from "next/link";
import { ChangePasswordForm, ReplaceCodesForm } from "../../../components/AuthForms";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { authEnabled, mayViewSensitive, requireSession } from "../../../lib/auth";
import { signOutOthersAction } from "../../../lib/authActions";
import { prisma } from "../../../lib/db";
import { deviceName } from "../../../lib/deviceName";

const when = (date: Date) => date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const MUTED = "text-sm text-zinc-500 dark:text-zinc-400";

export default async function AccountPage() {
  if (!(await authEnabled())) {
    return (
      <div className="card max-w-2xl">
        <h2 className="font-semibold">Logins are off</h2>
        <p className={`mt-1 ${MUTED}`}>
          Anyone who can reach this address can open your books. To turn logins on, run this in the Beanstalk folder on
          the computer that runs it, then open the link it prints:
        </p>
        <p className="mt-2 font-mono text-sm">npm run user -- add you@example.com &quot;Your name&quot;</p>
      </div>
    );
  }
  const session = await requireSession();
  const [sessions, codesLeft, verified] = await Promise.all([
    prisma.session.findMany({
      where: { userId: session.userId, pending: false, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: "desc" },
    }),
    prisma.recoveryCode.count({ where: { userId: session.userId, usedAt: null } }),
    mayViewSensitive(),
  ]);
  const unlock = (
    <Link href="/verify?next=/settings/account" className="btn self-start">
      Enter a code to change this
    </Link>
  );

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="card">
        <h2 className="font-semibold">{session.user.name}</h2>
        <p className={MUTED}>{session.user.email}</p>
      </div>

      <div className="card flex flex-col gap-3">
        <h2 className="font-semibold">Password</h2>
        {verified ? <ChangePasswordForm /> : unlock}
      </div>

      <div className="card flex flex-col gap-3">
        <h2 className="font-semibold">Two-factor codes</h2>
        <p className={MUTED}>
          On. To move to a new phone, run <span className="font-mono">npm run user -- reset</span> with your email on the
          computer that runs Beanstalk.
        </p>
        <h3 className="text-sm font-medium">Recovery codes</h3>
        <p className={codesLeft < 4 ? "text-sm text-amber-700 dark:text-amber-400" : MUTED}>{codesLeft} of 10 left.</p>
        {verified ? <ReplaceCodesForm /> : unlock}
      </div>

      <div className="card flex flex-col gap-3">
        <h2 className="font-semibold">Signed-in devices</h2>
        <ul className="text-sm">
          {sessions.map((s) => (
            <li key={s.id} className="flex justify-between gap-4 border-t border-zinc-100 py-2 first:border-0 dark:border-zinc-800">
              <span>
                {deviceName(s.userAgent)}
                {s.id === session.id && <span className={MUTED}> · this device</span>}
              </span>
              <span className={MUTED}>last used {when(s.lastSeenAt)}</span>
            </li>
          ))}
        </ul>
        {sessions.length > 1 && (
          <form action={signOutOthersAction}>
            <ConfirmButton message="Sign out every other device?" className="btn">
              Sign out other devices
            </ConfirmButton>
          </form>
        )}
      </div>
    </div>
  );
}
