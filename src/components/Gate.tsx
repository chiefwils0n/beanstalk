import Link from "next/link";
import { canEdit, canOpen, isOwner } from "../lib/access";

// These only tidy the screen. The actions behind each button check for themselves.

/** Shows buttons and forms to those who may edit this business. */
export async function EditOnly({ businessId, children }: { businessId: string; children: React.ReactNode }) {
  return (await canEdit(businessId)) ? children : null;
}

export async function OwnerOnly({ children }: { children: React.ReactNode }) {
  return (await isOwner()) ? children : null;
}

/** Keeps a form on screen for viewers, but greyed out and without its buttons (see globals.css). */
export async function EditableFields({ businessId, children }: { businessId: string; children: React.ReactNode }) {
  return (
    <fieldset disabled={!(await canEdit(businessId))} className="min-w-0">
      {children}
    </fieldset>
  );
}

/** A link to a page some roles can't open. Those people see the words without the link. */
export async function PermittedLink({
  businessId,
  href,
  className,
  children,
}: {
  businessId: string;
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  if (!(await canOpen(businessId, href))) return children;
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
