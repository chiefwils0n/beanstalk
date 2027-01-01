import Link from "next/link";
import { isOwner } from "../lib/access";
import { formatDate } from "../lib/money";

/** Shown in place of Void/Delete when a record is dated in a closed period. */
export async function ClosedPeriodNote({ lockDate }: { lockDate: Date }) {
  const label = `books closed through ${formatDate(lockDate)}`;
  return (
    <span className="badge bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
      🔒 Closed period —{" "}
      {(await isOwner()) ? (
        <Link href="/settings/closing" className="underline">
          {label}
        </Link>
      ) : (
        label
      )}
    </span>
  );
}
