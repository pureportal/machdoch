import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/cloud/auth-frame";
import { ConnectConsent } from "@/components/cloud/connect-consent";
import { connectRequestId } from "@/lib/connect-request";
import { cloudSessionCookie } from "@/server/cloud/identity";
import { getCloudRuntime } from "@/server/cloud/runtime";
import { connectableOrganizations } from "@/server/pureportal/organizations";

export const dynamic = "force-dynamic";

export default async function Connect({
  searchParams,
}: {
  searchParams: Promise<{ request?: string }>;
}) {
  const requestId = connectRequestId.safeParse((await searchParams).request);
  if (!requestId.success)
    return (
      <AuthFrame>
        <h1>Connect app</h1>
        <p role="alert">
          This connection request is invalid. Reconnect from the app.
        </p>
      </AuthFrame>
    );
  const runtime = await getCloudRuntime();
  const token = (await cookies()).get(cloudSessionCookie)?.value ?? "";
  const actor = await runtime.identity.authenticate(token);
  if (!actor)
    redirect(
      (await runtime.authentication.twoFactor.challenge(token))
        ? `/cloud/two-factor?connect=${requestId.data}`
        : `/cloud/login?connect=${requestId.data}`,
    );
  return (
    <ConnectConsent
      requestId={requestId.data}
      organizations={await connectableOrganizations(
        runtime.database,
        actor.userId,
      )}
    />
  );
}
