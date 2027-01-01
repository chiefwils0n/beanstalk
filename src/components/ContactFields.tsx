import Link from "next/link";
import type { Contact, ContactType } from "@prisma/client";

export type ParentOption = { id: string; name: string };

/** Shared field grid for the create and edit contact forms (server-rendered). */
export function ContactFields({
  contact,
  types,
  parents,
  taxId = "",
  taxIdLocked = false,
  taxIdHidden = false,
  mayShowTaxId = true,
  taxIdEncrypted = false,
}: {
  contact?: Contact;
  types: ContactType[];
  parents: ParentOption[];
  /** The contact's tax ID, already decrypted by the page (never read contact.taxId here). */
  taxId?: string;
  /** A tax ID is stored but can't be decrypted right now. */
  taxIdLocked?: boolean;
  /** A tax ID is stored but stays hidden until the user enters a code. */
  taxIdHidden?: boolean;
  /** False for viewers, who never see full tax IDs. */
  mayShowTaxId?: boolean;
  /** Tax IDs are encrypted when saved. */
  taxIdEncrypted?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div>
        <label className="label">Type</label>
        <select name="typeId" className="input" defaultValue={contact?.typeId ?? types[0]?.id ?? ""}>
          <option value="">— none —</option>
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">First name</label>
        <input name="firstName" className="input" defaultValue={contact?.firstName ?? ""} />
      </div>
      <div>
        <label className="label">Last name</label>
        <input name="lastName" className="input" defaultValue={contact?.lastName ?? ""} />
      </div>
      <div>
        <label className="label">Company</label>
        <input name="company" className="input" defaultValue={contact?.company ?? ""} />
      </div>
      <div>
        <label className="label">Display name (defaults to company or first/last)</label>
        <input name="name" className="input" defaultValue={contact?.name ?? ""} />
      </div>
      <div>
        <label className="label">Nest under (e.g. household, organization)</label>
        <select name="parentId" className="input" defaultValue={contact?.parentId ?? ""}>
          <option value="">— top level —</option>
          {parents
            .filter((p) => p.id !== contact?.id)
            .map((parent) => (
              <option key={parent.id} value={parent.id}>
                {parent.name}
              </option>
            ))}
        </select>
      </div>
      <div>
        <label className="label">Email</label>
        <input name="email" type="email" className="input" defaultValue={contact?.email ?? ""} />
      </div>
      <div>
        <label className="label">Phone</label>
        <input name="phone" className="input" defaultValue={contact?.phone ?? ""} />
      </div>
      <div>
        <label className="label">Street address</label>
        <input name="address" className="input" defaultValue={contact?.address ?? ""} />
      </div>
      <div>
        <label className="label">City</label>
        <input name="city" className="input" defaultValue={contact?.city ?? ""} />
      </div>
      <div>
        <label className="label">State</label>
        <input name="state" className="input" defaultValue={contact?.state ?? ""} />
      </div>
      <div>
        <label className="label">ZIP</label>
        <input name="zip" className="input" defaultValue={contact?.zip ?? ""} />
      </div>
      <div>
        <label className="label">
          Tax ID (EIN or SSN, for 1099s){taxIdEncrypted && " · stored encrypted"}
        </label>
        <input
          name="taxId"
          className="input"
          inputMode="numeric"
          autoComplete="off"
          placeholder={taxIdHidden ? "On file — hidden" : taxIdLocked ? "On file — encryption key unavailable" : "12-3456789"}
          defaultValue={taxId}
        />
        {taxIdHidden && mayShowTaxId && contact && (
          <>
            {/* Blank means "keep the stored one", as for a locked ID. */}
            <input type="hidden" name="taxIdLocked" value="1" />
            <Link
              href={`/verify?next=${encodeURIComponent(`/contacts/${contact.id}`)}`}
              className="mt-1 inline-block text-xs text-emerald-700 hover:underline dark:text-emerald-600"
            >
              Enter a code to show it
            </Link>
          </>
        )}
        {taxIdLocked && (
          <>
            <input type="hidden" name="taxIdLocked" value="1" />
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
              A tax ID is on file but can&apos;t be decrypted right now. Leave this blank to keep it,
              or type a new one to replace it.
            </p>
          </>
        )}
      </div>
      <div className="sm:col-span-3">
        <label className="label">Notes</label>
        <textarea name="notes" rows={2} className="input" defaultValue={contact?.notes ?? ""} />
      </div>
    </div>
  );
}
