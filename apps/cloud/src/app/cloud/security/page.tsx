import { AuthFrame } from "@/components/cloud/auth-frame";
import { CloudSecurity } from "@/components/cloud/cloud-auth";
import { requireCloudSignIn } from "@/server/cloud/page-auth";

export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  await requireCloudSignIn("/cloud/security");
  return (
    <AuthFrame>
      <h1>Security</h1>
      <CloudSecurity />
    </AuthFrame>
  );
}
