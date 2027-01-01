import { SettingsTabs } from "../../components/SettingsTabs";
import { canEdit, isOwner } from "../../lib/access";
import { getActiveBusiness } from "../../lib/business";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const active = await getActiveBusiness();
  const level = (await isOwner()) ? "owner" : active && (await canEdit(active.id)) ? "editor" : "anyone";
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Settings</h1>
        <SettingsTabs level={level} />
      </div>
      {children}
    </div>
  );
}
