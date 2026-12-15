import { CloudAuthForm } from "@/components/cloud/auth-form";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCloudRuntime } from "@/server/cloud/runtime";
import { cloudSessionCookie } from "@/server/cloud/identity";
import { cloudId } from "@/lib/cloud-contract";
import { connectPath, connectRequestId } from "@/lib/connect-request";
export const dynamic = "force-dynamic";
export default async function CloudLogin({
  searchParams,
}: {
  searchParams: Promise<{ authorize?: string; connect?: string }>;
}) {
  const runtime = await getCloudRuntime();
  const initialized = await runtime.database.transaction(async (sql) =>
    Boolean(
      (await sql.query("SELECT id FROM cloud_organizations LIMIT 1")).rows
        .length,
    ),
  );
  if (!initialized) redirect("/cloud/setup");
  const parameters = await searchParams;
  const authorization = cloudId.safeParse(parameters.authorize);
  const connection = connectRequestId.safeParse(parameters.connect);
  const token = (await cookies()).get(cloudSessionCookie)?.value ?? "";
  if (await runtime.identity.authenticate(token))
    redirect(
      connection.success
        ? connectPath(connection.data)
        : authorization.success
          ? `/cloud/authorize?requestId=${authorization.data}`
          : "/cloud/issues",
    );
  return (
    <CloudAuthForm
      authorizationId={authorization.success ? authorization.data : undefined}
      connectRequestId={connection.success ? connection.data : undefined}
    />
  );
}
