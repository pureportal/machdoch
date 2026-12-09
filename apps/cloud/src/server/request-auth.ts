import type { ClientUser } from "../lib/client-access";
import { HttpError } from "./errors";
import type { FleetRuntime } from "./runtime";
import { getCloudRuntime } from "./cloud/runtime";
import { cloudSessionCookie, installationSessionSql } from "./cloud/identity";

export interface AuthenticatedSession extends ClientUser {
  username: string;
  sessionId: string;
  sessionHash: string;
  organizationId: string;
  userId: string;
}

export const sessionCookieName = cloudSessionCookie;

export async function authenticateRequest(
  _runtime: FleetRuntime,
  request: Request,
): Promise<AuthenticatedSession | null> {
  const cloud = await getCloudRuntime();
  const session = await cloud.identity.session(request, { ip: null });
  if (!session) return null;
  const actor = session.actor;
  const user = await cloud.database.transaction(
    async (sql) =>
      (
        await sql.query<{
          name: string;
          manager: boolean;
          starts_tasks: boolean;
        }>(
          `SELECT u.display_name AS name,cloud_member_can(m.organization_id,m.user_id,'clients.manage') AS manager,
      cloud_member_can(m.organization_id,m.user_id,'ai.tasks') AS starts_tasks FROM organization_members m
      JOIN users u ON u.id=m.user_id
      JOIN cloud_installation i ON i.organization_id=m.organization_id AND i.id=1
      WHERE m.organization_id=$1 AND m.user_id=$2 AND m.active AND u.status='active'`,
          [actor.organizationId, actor.userId],
        )
      ).rows[0],
  );
  if (!user)
    throw new HttpError(403, "You do not have access to these clients.");
  if (session.mfaRequired)
    throw new HttpError(403, "Set up two-step verification to continue.");
  return {
    ...actor,
    username: user.name,
    manager: user.manager,
    startsTasks: user.starts_tasks,
    sessionId: session.sessionHash,
    sessionHash: session.sessionHash,
  };
}

export async function requireMember(
  runtime: FleetRuntime,
  request: Request,
): Promise<AuthenticatedSession> {
  const session = await authenticateRequest(runtime, request);
  if (!session) throw new HttpError(401, "Authentication is required.");
  return session;
}

export async function requireManager(
  runtime: FleetRuntime,
  request: Request,
): Promise<AuthenticatedSession> {
  const session = await requireMember(runtime, request);
  if (!session.manager)
    throw new HttpError(403, "You do not have access to these clients.");
  return session;
}

export async function requireMutation(
  runtime: FleetRuntime,
  request: Request,
): Promise<AuthenticatedSession> {
  const session = await requireMemberMutation(runtime, request);
  if (!session.manager)
    throw new HttpError(403, "You do not have access to these clients.");
  return session;
}

export async function requireMemberMutation(
  runtime: FleetRuntime,
  request: Request,
): Promise<AuthenticatedSession> {
  const session = await requireMember(runtime, request);
  if (!hasSameOrigin(runtime, request))
    throw new HttpError(403, "Reload the page and try again.");
  return session;
}

export function hasSameOrigin(
  runtime: FleetRuntime,
  request: Request,
): boolean {
  return (
    request.headers.get("sec-fetch-site") !== "cross-site" &&
    request.headers.get("origin") === runtime.config.externalBaseUrl
  );
}

export async function isRemoteSessionActive(
  sessionHash: string,
): Promise<boolean> {
  const cloud = await getCloudRuntime();
  return cloud.database.transaction(async (sql) =>
    Boolean(
      (await sql.query(installationSessionSql, [sessionHash])).rows.length,
    ),
  );
}

export function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  return /^Bearer ([^\s]+)$/iu.exec(authorization ?? "")?.[1] ?? null;
}

export function cookieValue(request: Request, name: string): string | null {
  return cookieHeaderValue(request.headers.get("cookie"), name);
}

export function cookieHeaderValue(
  cookie: string | null | undefined,
  name: string,
): string | null {
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}

export function requestAccess(
  runtime: FleetRuntime,
  request: Request,
): { authorize: () => Promise<ClientUser>; signal: AbortSignal } {
  return {
    authorize: () => requireMemberMutation(runtime, request),
    signal: request.signal,
  };
}
