import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getCloudRuntime } from "./runtime";

export async function pageRequest(): Promise<Request> {
  const incoming = await headers();
  const forwarded = new Headers();
  for (const name of ["cookie", "user-agent"]) {
    const value = incoming.get(name);
    if (value) forwarded.set(name, value);
  }
  const runtime = await getCloudRuntime();
  return new Request(`${runtime.origin}/cloud`, { headers: forwarded });
}

export const requireCloudSignIn = cache(async (returnTo = "/cloud") => {
  const runtime = await getCloudRuntime();
  const session = await runtime.identity.session(await pageRequest(), {
    ip: null,
  });
  if (!session)
    redirect(`/cloud/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
  return { runtime, session };
});

export const requireCloudPageSession = cache(async (returnTo = "/cloud") => {
  const { runtime, session } = await requireCloudSignIn(returnTo);
  if (session.mfaRequired) redirect("/cloud/security");
  if (await runtime.identity.setupPending(session)) redirect("/cloud/setup");
  return { runtime, actor: session.actor };
});

export const requireCloudWorkspace = cache(async () => {
  const session = await requireCloudPageSession();
  const workspace = await session.runtime.planning.workspace(session.actor);
  return { ...session, workspace };
});
