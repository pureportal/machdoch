import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/cloud/auth-frame";
import { CloudSignIn } from "@/components/cloud/cloud-auth";
import { pageRequest } from "@/server/cloud/page-auth";
import { getCloudRuntime } from "@/server/cloud/runtime";

export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string }>;
}) {
  const requested = (await searchParams).returnTo ?? "";
  const returnTo =
    requested.startsWith("/") && !requested.startsWith("//")
      ? requested
      : "/cloud";
  const runtime = await getCloudRuntime();
  if (await runtime.identity.session(await pageRequest(), { ip: null }))
    redirect(returnTo);
  if (await runtime.identity.setupPending(null)) redirect("/cloud/setup");
  return (
    <AuthFrame>
      <CloudSignIn returnTo={returnTo} />
    </AuthFrame>
  );
}
