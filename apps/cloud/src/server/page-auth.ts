import { notFound, redirect } from "next/navigation";
import { canUseClient } from "../lib/client-access";
import { authenticateRequest, type AuthenticatedSession } from "./request-auth";
import type { FleetInstance } from "./fleet-store";
import { getRuntime } from "./runtime";
import { pageRequest, requireCloudPageSession } from "./cloud/page-auth";

export async function pageSession(): Promise<AuthenticatedSession | null> {
  return authenticateRequest(getRuntime(), await pageRequest());
}

export async function requirePageSession(): Promise<AuthenticatedSession> {
  await requireCloudPageSession();
  const session = await pageSession();
  if (!session) redirect("/cloud/sign-in");
  return session;
}

export async function requireManagerPage(): Promise<AuthenticatedSession> {
  const session = await requirePageSession();
  if (!session.manager) redirect("/instances");
  return session;
}

export async function requireUsableInstancePage(
  instanceId: string,
): Promise<FleetInstance> {
  const viewer = await requirePageSession();
  const instance = await getRuntime().fleetStore.getInstance(instanceId);
  if (!instance || instance.revokedAt !== null) notFound();
  if (!canUseClient(viewer, instance)) redirect("/instances");
  return instance;
}
