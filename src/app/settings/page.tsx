import { redirect } from "next/navigation";
import { isOwner } from "../../lib/access";

export default async function SettingsPage() {
  redirect((await isOwner()) ? "/settings/businesses" : "/settings/account");
}
