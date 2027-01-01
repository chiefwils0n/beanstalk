import Link from "next/link";
import { prisma } from "../../../lib/db";
import { requireEditableBusiness } from "../../../lib/business";
import { saveFixedAsset, deleteFixedAsset } from "../../../lib/actions";
import { ConfirmButton } from "../../../components/ConfirmButton";
import { formatDate, formatMoney, toDateInput } from "../../../lib/money";
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABELS,
  ASSET_CONVENTIONS,
  ASSET_CONVENTION_LABELS,
  type AssetCategory,
  type AssetConvention,
} from "../../../lib/fixedAssets";

export default async function FixedAssetsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const business = await requireEditableBusiness();
  const sp = await searchParams;
  const [assets, classes] = await Promise.all([
    prisma.fixedAsset.findMany({
      where: { businessId: business.id },
      orderBy: [{ placedInService: "asc" }, { name: "asc" }],
      include: { class: true },
    }),
    prisma.class.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
  ]);
  const editing = sp.edit ? assets.find((a) => a.id === sp.edit) : undefined;

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        The asset register behind the{" "}
        <Link href="/reports/fixed-assets" className="text-emerald-700 dark:text-emerald-600 hover:underline">
          Fixed Assets &amp; Depreciation
        </Link>{" "}
        report. Depreciation is calculated straight-line from cost, life and convention; nothing
        here posts to the ledger. Use a life of 0 for land.
      </p>

      <div className="card overflow-x-auto p-0">
        {assets.length === 0 ? (
          <p className="p-4 text-sm text-zinc-500 dark:text-zinc-400">No assets yet — add one below.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Asset</th>
                <th className="th">Class</th>
                <th className="th">Category</th>
                <th className="th">In service</th>
                <th className="th text-right">Cost</th>
                <th className="th text-right">Life</th>
                <th className="th">Convention</th>
                <th className="th">Disposed</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id} className={editing?.id === a.id ? "bg-emerald-50 dark:bg-emerald-950/30" : ""}>
                  <td className="td">
                    {a.name}
                    {a.notes && <div className="text-xs text-zinc-500 dark:text-zinc-400">{a.notes}</div>}
                  </td>
                  <td className="td text-zinc-500 dark:text-zinc-400">{a.class?.name ?? "—"}</td>
                  <td className="td text-zinc-500 dark:text-zinc-400">{ASSET_CATEGORY_LABELS[a.category as AssetCategory] ?? a.category}</td>
                  <td className="td whitespace-nowrap">{formatDate(a.placedInService)}</td>
                  <td className="td text-right money">{formatMoney(a.cost)}</td>
                  <td className="td text-right whitespace-nowrap">{a.lifeYears > 0 ? `${a.lifeYears} yr` : "—"}</td>
                  <td className="td text-zinc-500 dark:text-zinc-400">
                    {a.lifeYears > 0 ? (ASSET_CONVENTION_LABELS[a.convention as AssetConvention] ?? a.convention) : "—"}
                  </td>
                  <td className="td whitespace-nowrap">{a.disposedAt ? formatDate(a.disposedAt) : "—"}</td>
                  <td className="td text-right">
                    <div className="flex justify-end gap-1">
                      <Link className="btn btn-sm" href={`/settings/fixed-assets?edit=${a.id}`}>
                        Edit
                      </Link>
                      <form action={deleteFixedAsset}>
                        <input type="hidden" name="id" value={a.id} />
                        <ConfirmButton message={`Delete asset ${a.name}? No transactions are changed.`}>
                          Delete
                        </ConfirmButton>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 font-semibold">{editing ? `Edit ${editing.name}` : "New asset"}</h2>
        {/* key: remount so the fields pick up the asset being edited */}
        <form action={saveFixedAsset} key={editing?.id ?? "new"} className="grid gap-3 sm:grid-cols-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div>
            <label className="label">Name</label>
            <input name="name" required defaultValue={editing?.name ?? ""} className="input" placeholder="e.g. Building — original cost" />
          </div>
          <div>
            <label className="label">Class</label>
            <select name="classId" defaultValue={editing?.classId ?? ""} className="input">
              <option value="">No class</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Category</label>
            <select name="category" defaultValue={editing?.category ?? "BUILDING"} className="input">
              {ASSET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {ASSET_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Placed in service</label>
            <input
              name="placedInService"
              type="date"
              required
              defaultValue={editing ? toDateInput(editing.placedInService) : ""}
              className="input"
            />
          </div>
          <div>
            <label className="label">Cost (depreciable basis)</label>
            <input name="cost" required inputMode="decimal" defaultValue={editing ? (editing.cost / 100).toFixed(2) : ""} className="input" />
          </div>
          <div>
            <label className="label">Life in years (0 = land)</label>
            <input name="lifeYears" type="number" min="0" step="any" required defaultValue={editing?.lifeYears ?? 27.5} className="input" />
          </div>
          <div>
            <label className="label">Convention</label>
            <select name="convention" defaultValue={editing?.convention ?? "MID_MONTH"} className="input">
              {ASSET_CONVENTIONS.map((c) => (
                <option key={c} value={c}>
                  {ASSET_CONVENTION_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Disposed (optional)</label>
            <input name="disposedAt" type="date" defaultValue={editing?.disposedAt ? toDateInput(editing.disposedAt) : ""} className="input" />
          </div>
          <div>
            <label className="label">Notes</label>
            <input name="notes" defaultValue={editing?.notes ?? ""} className="input" />
          </div>
          <div className="flex items-center gap-2 sm:col-span-3">
            <button className="btn btn-primary">{editing ? "Save asset" : "Add asset"}</button>
            {editing && (
              <Link href="/settings/fixed-assets" className="btn">
                Cancel
              </Link>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
