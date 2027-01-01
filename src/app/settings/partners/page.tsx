import { prisma } from "../../../lib/db";
import { requireEditableBusiness } from "../../../lib/business";
import { createPartner, updatePartner, deletePartner } from "../../../lib/actions";
import { ConfirmButton } from "../../../components/ConfirmButton";

function ContactSelect({
  contacts,
  defaultValue,
  form,
}: {
  contacts: { id: string; name: string }[];
  defaultValue?: string | null;
  form?: string;
}) {
  return (
    <select name="contactId" defaultValue={defaultValue ?? ""} form={form} className="input max-w-56" aria-label="Contact">
      <option value="">No contact</option>
      {contacts.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export default async function PartnersPage() {
  const business = await requireEditableBusiness();
  const [partners, contacts] = await Promise.all([
    prisma.partner.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
    prisma.contact.findMany({
      where: { businessId: business.id },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const total = partners.reduce((s, p) => s + p.ownershipPct, 0);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Partners (or members, or shareholders) and their ownership percentages drive the Partner
        Capital report. Link a partner to a contact and any equity line tagged with that contact
        counts as that partner&apos;s own contribution or distribution; everything else is shared
        by percentage.
      </p>

      <div className="card">
        {partners.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No partners yet — add one below.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Partner</th>
                <th className="th">Ownership %</th>
                <th className="th">Contact</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.id}>
                  <td className="td">
                    <form action={updatePartner} id={`partner-${p.id}`}>
                      <input type="hidden" name="id" value={p.id} />
                      <input name="name" defaultValue={p.name} required className="input max-w-64" aria-label="Name" />
                    </form>
                  </td>
                  <td className="td">
                    <input
                      name="ownershipPct"
                      type="number"
                      min="0"
                      max="100"
                      step="any"
                      defaultValue={p.ownershipPct}
                      form={`partner-${p.id}`}
                      required
                      className="input max-w-28"
                      aria-label="Ownership percent"
                    />
                  </td>
                  <td className="td">
                    <ContactSelect contacts={contacts} defaultValue={p.contactId} form={`partner-${p.id}`} />
                  </td>
                  <td className="td text-right">
                    <div className="flex justify-end gap-1">
                      <button className="btn btn-sm" form={`partner-${p.id}`}>
                        Save
                      </button>
                      <form action={deletePartner}>
                        <input type="hidden" name="id" value={p.id} />
                        <ConfirmButton message={`Remove partner ${p.name}? No transactions are changed.`}>
                          Delete
                        </ConfirmButton>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
              <tr className="total-row">
                <td className="td font-bold">Total</td>
                <td className={`td font-bold ${Math.abs(total - 100) > 0.001 ? "text-amber-700 dark:text-amber-400" : ""}`}>
                  {total}%{Math.abs(total - 100) > 0.001 && " — should add up to 100%"}
                </td>
                <td className="td" colSpan={2} />
              </tr>
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 font-semibold">New partner</h2>
        <form action={createPartner} className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label">Name</label>
            <input name="name" required className="input" />
          </div>
          <div>
            <label className="label">Ownership %</label>
            <input name="ownershipPct" type="number" min="0" max="100" step="any" required className="input max-w-28" />
          </div>
          <div>
            <label className="label">Contact (optional)</label>
            <ContactSelect contacts={contacts} />
          </div>
          <button className="btn btn-primary">Add partner</button>
        </form>
      </div>
    </div>
  );
}
