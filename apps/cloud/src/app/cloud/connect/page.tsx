import { AuthFrame } from "@/components/cloud/auth-frame";
import { CloudClientConsent } from "@/components/cloud/cloud-auth";
import { requireCloudPageSession } from "@/server/cloud/page-auth";

export const dynamic = "force-dynamic";

export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string }>;
}) {
  const requestId = (await searchParams).request ?? "";
  await requireCloudPageSession(
    `/cloud/connect?request=${encodeURIComponent(requestId)}`,
  );
  return (
    <AuthFrame>
      <CloudClientConsent requestId={requestId} />
    </AuthFrame>
  );
}
