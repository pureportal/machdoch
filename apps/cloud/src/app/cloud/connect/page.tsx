import { AuthFrame } from "@/components/cloud/auth-frame";
import { ConnectConsent } from "@/components/cloud/connect-consent";
import { requireCloudPageSession } from "@/server/cloud/page-auth";
import { connectableOrganizations } from "@/server/pureportal/organizations";

export const dynamic = "force-dynamic";

export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string }>;
}) {
  const requestId = (await searchParams).request ?? "";
  const { runtime, actor } = await requireCloudPageSession(
    `/oauth/consent?request=${encodeURIComponent(requestId)}`,
  );
  return (
    <AuthFrame>
      <ConnectConsent
        requestId={requestId}
        organizations={await connectableOrganizations(
          runtime.database,
          actor.userId,
        )}
      />
    </AuthFrame>
  );
}
