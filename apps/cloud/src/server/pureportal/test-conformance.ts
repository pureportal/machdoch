import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { ConformanceTarget, UserSlot } from "@pureportal/conformance";
import { SLUG, TITLE } from "../../contract/shared";
import { defaultEstimateScale } from "../../lib/cloud-contract";
import { handleCloudApi } from "../cloud/api";
import type { CloudRuntime } from "../cloud/runtime";
import {
  completeTestSetup,
  createTestOwner,
  createTestSession,
} from "../cloud/test-database";

const CLIENT_ADDRESS = "127.0.0.1";
const API_ROUTE = /^\/(?:api\/v1\/|api\/docs$|mcp$|\.well-known\/oauth-)/;
const IDENTITY_ROUTE = /^\/(?:auth\/|oauth\/(?!consent$))/;

async function pageRequest(
  pages: string,
  host: string,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const body = ["GET", "HEAD"].includes(request.method)
    ? null
    : Buffer.from(await request.arrayBuffer());
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      new URL(url.pathname + url.search, pages),
      {
        method: request.method,
        headers: { ...Object.fromEntries(request.headers), host },
      },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("error", reject);
        incoming.on("end", () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers))
            for (const item of [value ?? []].flat()) headers.append(name, item);
          const status = incoming.statusCode ?? 502;
          resolve(
            new Response(
              [204, 304].includes(status) ? null : Buffer.concat(chunks),
              { status, headers },
            ),
          );
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function addMember(
  runtime: CloudRuntime,
  organizationId: string,
): Promise<string> {
  const userId = randomUUID();
  await runtime.database.transaction(async (sql) => {
    await sql.query(
      "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Second')",
      [userId, `conformance-${userId}@example.test`],
    );
    await sql.query(
      "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'member')",
      [organizationId, userId],
    );
  });
  return userId;
}

export async function cloudConformanceTarget(
  runtime: CloudRuntime,
  pages: string | null,
): Promise<Omit<ConformanceTarget, "clientMetadata" | "snapshot">> {
  const owner = await createTestOwner(
    runtime.database,
    `conformance-${randomUUID()}@example.test`,
  );
  await completeTestSetup(runtime.database);
  const cookies = new Map<UserSlot, string>([
    ["first", (await createTestSession(runtime.database, owner.userId)).cookie],
    [
      "second",
      (
        await createTestSession(
          runtime.database,
          await addMember(runtime, owner.organizationId),
        )
      ).cookie,
    ],
  ]);
  await runtime.planning.createTeam(owner, randomUUID(), {
    name: "Platform",
    key: "PLT",
    visibility: "organization",
    estimateScale: defaultEstimateScale,
  });
  const api = async <T>(
    user: UserSlot,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> => {
    const response = await handleCloudApi(
      new Request(`${runtime.origin}/api/v1/${path}`, {
        method,
        headers: {
          cookie: cookies.get(user)!,
          origin: runtime.origin,
          "content-type": "application/json",
          "idempotency-key": randomUUID(),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      CLIENT_ADDRESS,
      runtime,
    );
    if (!response.ok)
      throw new Error(
        `${method} ${path} returned ${response.status}: ${await response.text()}`,
      );
    return (await response.json()) as T;
  };
  return {
    url: runtime.origin,
    slug: SLUG,
    title: TITLE,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (IDENTITY_ROUTE.test(pathname))
        return (
          (await runtime.identity.handle(request, { ip: CLIENT_ADDRESS })) ??
          new Response(null, { status: 404 })
        );
      if (API_ROUTE.test(pathname))
        return handleCloudApi(request, CLIENT_ADDRESS, runtime);
      if (!pages) throw new Error(`${pathname} needs the pages server`);
      return pageRequest(pages, new URL(runtime.origin).host, request);
    },
    signIn: async (user) => cookies.get(user)!,
    consent: async ({ location, user, scopes }) => {
      const requestId = location.searchParams.get("request")!;
      const pending = await api<{ status: string; location?: string }>(
        user,
        "GET",
        `authorization-requests/${requestId}`,
      );
      if (pending.status === "redirect") return new URL(pending.location!);
      const decided = await api<{ location: string }>(
        user,
        "POST",
        `authorization-requests/${requestId}/decide`,
        { decision: "allow", scopes, tenantId: owner.organizationId },
      );
      return new URL(decided.location);
    },
    personalAccessToken: async () =>
      (
        await api<{ token: string }>("first", "POST", "access-tokens", {
          name: "Conformance",
          scopes: ["mcp:read", "mcp:write"],
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        })
      ).token,
  };
}
