import Link from "next/link";
import { prisma } from "../../../lib/db";
import { requireEditableBusiness } from "../../../lib/business";
import { ensureDefaultContactTypes } from "../../../lib/contacts";
import { createContact } from "../../../lib/actions";
import { ContactFields } from "../../../components/ContactFields";
import { taxIdKeyState } from "../../../lib/taxIdCrypto";

export default async function NewContactPage() {
  const business = await requireEditableBusiness();
  await ensureDefaultContactTypes(business.id);
  const [contacts, types] = await Promise.all([
    prisma.contact.findMany({
      where: { businessId: business.id },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.contactType.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
  ]);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <Link href="/contacts" className="text-sm text-emerald-700 dark:text-emerald-600 hover:underline">
          ← Contacts
        </Link>
        <h1 className="page-title mt-1">New contact</h1>
      </div>
      <div className="card">
        <form action={createContact}>
          <ContactFields types={types} parents={contacts} taxIdEncrypted={taxIdKeyState().key !== null} />
          <div className="mt-4 flex items-center gap-2">
            <button className="btn btn-primary">Add contact</button>
            <Link href="/contacts" className="btn">
              Cancel
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
