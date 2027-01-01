import qrcode from "qrcode-generator";
import { AuthCard } from "../../../components/AuthCard";
import { SetupForm, type SetupStep } from "../../../components/AuthForms";
import { findSetupUser } from "../../../lib/authCore";
import { openSecret } from "../../../lib/authKey";
import { prisma } from "../../../lib/db";
import { totpUri } from "../../../lib/totp";

// The link itself is a secret: don't pass it on, or keep it.
export const metadata = { title: "Set up your login · Beanstalk", referrer: "no-referrer" as const };

function qrPath(text: string): { size: number; path: string } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const margin = 4; // the blank border scanners need
  const count = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) if (qr.isDark(y, x)) path += `M${x + margin} ${y + margin}h1v1h-1z`;
  }
  return { size: count + margin * 2, path };
}

export default async function SetupPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await findSetupUser(prisma, token);
  let step: SetupStep = { name: "expired" };
  if (user?.passwordHash && user.totpSecret) {
    const secret = openSecret(user.totpSecret);
    step = { name: "scan", email: user.email, secret, qr: qrPath(totpUri(secret, user.email)) };
  } else if (user) {
    step = { name: "password", email: user.email };
  }
  return (
    <AuthCard>
      <SetupForm token={token} step={step} />
    </AuthCard>
  );
}
