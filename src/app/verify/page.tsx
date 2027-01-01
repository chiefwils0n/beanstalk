import { redirect } from "next/navigation";
import { CodeForm } from "../../components/AuthForms";
import { authEnabled, mayViewSensitive, requireSession } from "../../lib/auth";
import { safeNext } from "../../lib/authPaths";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (!(await authEnabled())) redirect(next);
  await requireSession();
  if (await mayViewSensitive()) redirect(next);
  return (
    <div className="card flex max-w-sm flex-col gap-4">
      <h1 className="font-semibold">Confirm it&apos;s you</h1>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        This step involves sensitive information. You won&apos;t be asked again for 10 minutes.
      </p>
      <CodeForm next={next} purpose="verify" />
    </div>
  );
}
