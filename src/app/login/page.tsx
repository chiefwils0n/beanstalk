import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { AuthCard } from "../../components/AuthCard";
import { CodeForm, SignInForm } from "../../components/AuthForms";
import { authEnabled, currentSession } from "../../lib/auth";
import { cancelSignInAction } from "../../lib/authActions";
import { LOGIN_COOKIE } from "../../lib/authCookies";
import { findPending } from "../../lib/authCore";
import { safeNext } from "../../lib/authPaths";
import { prisma } from "../../lib/db";

export const metadata = { title: "Sign in · Beanstalk" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; expired?: string }>;
}) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (!(await authEnabled()) || (await currentSession())) redirect(next);

  if (await findPending(prisma, (await cookies()).get(LOGIN_COOKIE)?.value)) {
    return (
      <AuthCard>
        <CodeForm next={next} purpose="sign-in" />
        <form action={cancelSignInAction} className="text-center">
          <button className="text-sm text-zinc-500 underline dark:text-zinc-400">Start over</button>
        </form>
      </AuthCard>
    );
  }
  return (
    <AuthCard>
      {sp.expired && (
        <p className="text-sm text-amber-700 dark:text-amber-400">That took too long. Please sign in again.</p>
      )}
      <SignInForm next={next} />
    </AuthCard>
  );
}
