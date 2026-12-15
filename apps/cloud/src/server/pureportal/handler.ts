import { API_PREFIX, createApiHandler, type ApiHandler } from "@pureportal/api";
import { createPgIdempotencyStore } from "@pureportal/api/pg";
import type { AuthorizationServer } from "@pureportal/oauth";
import { createConnectionsRouter, type McpEndpoint } from "@pureportal/server";
import { createPgAuditStore } from "@pureportal/server/pg";
import { cloudDocument } from "../../contract";
import { TITLE } from "../../contract/shared";
import { isCloudError } from "../cloud/access";
import { cloudCsrfHeader, cloudSessionCookie } from "../cloud/identity";
import type { CloudRuntime } from "../cloud/runtime";
import { cookieValue } from "../request-auth";
import { labelsRouter } from "../routers/labels";
import { authSecret } from "./app-access";
import { cloudMcpEndpoint } from "./mcp";

export interface CloudPurePortal {
  api: ApiHandler;
  mcp: McpEndpoint;
  authorizationServer: AuthorizationServer;
  handles(request: Request): boolean;
}

const instances = new WeakMap<CloudRuntime, Promise<CloudPurePortal>>();

function routeMatcher(document: {
  paths?: Record<string, Record<string, unknown> | undefined>;
}): (method: string, pathname: string) => boolean {
  const routes = Object.entries(document.paths ?? {}).map(
    ([path, operations]) => ({
      pattern: new RegExp(
        `^${API_PREFIX}${path.replace(/\{[^/]+\}/g, "[^/]+")}$`,
      ),
      methods: new Set(
        Object.keys(operations ?? {}).map((method) => method.toUpperCase()),
      ),
    }),
  );
  return (method, pathname) =>
    routes.some(
      (route) => route.methods.has(method) && route.pattern.test(pathname),
    );
}

async function createCloudPurePortal(
  runtime: CloudRuntime,
): Promise<CloudPurePortal> {
  const document = await cloudDocument();
  const matches = routeMatcher(document);
  const authorizationServer = runtime.appAccess.server;
  const auditStore = createPgAuditStore(runtime.database.pool);
  const api = createApiHandler({
    router: {
      labels: labelsRouter(runtime),
      ...createConnectionsRouter({ authorizationServer, auditStore }),
    },
    origin: runtime.origin,
    title: TITLE,
    document,
    authorizationServer,
    sessionUser: async (request) => {
      if (authorizationServer.carriesOwnToken(request)) return null;
      const token = cookieValue(request, cloudSessionCookie);
      if (!token) return null;
      const csrf = ["GET", "HEAD"].includes(request.method)
        ? undefined
        : (request.headers.get(cloudCsrfHeader) ?? "");
      try {
        const actor = await runtime.identity.authenticate(token, csrf);
        return actor
          ? { userId: actor.userId, tenantId: actor.organizationId }
          : null;
      } catch (error) {
        if (isCloudError(error)) return null;
        throw error;
      }
    },
    idempotency: createPgIdempotencyStore(runtime.database.pool),
  });
  const mcp = cloudMcpEndpoint({
    runtime,
    document,
    api,
    authorizationServer,
    auditStore,
    secret: authSecret(),
  });
  return {
    api,
    mcp,
    authorizationServer,
    handles: (request) => {
      const { pathname } = new URL(request.url);
      return (
        pathname === "/api/docs" ||
        pathname === `${API_PREFIX}/openapi.json` ||
        matches(request.method, pathname)
      );
    },
  };
}

export function cloudPurePortal(
  runtime: CloudRuntime,
): Promise<CloudPurePortal> {
  const existing = instances.get(runtime);
  if (existing) return existing;
  const created = createCloudPurePortal(runtime);
  instances.set(runtime, created);
  created.catch(() => instances.delete(runtime));
  return created;
}

export async function closePurePortal(runtime: CloudRuntime): Promise<void> {
  const existing = instances.get(runtime);
  instances.delete(runtime);
  if (existing) await (await existing).mcp.close();
}

export async function handlePurePortal(
  runtime: CloudRuntime,
  request: Request,
  clientAddress: string,
): Promise<Response | null> {
  if (!runtime.origin) return null;
  const kit = await cloudPurePortal(runtime);
  return (
    (await kit.mcp.fetch(request)) ??
    (await kit.authorizationServer.handle(request, { clientAddress })) ??
    (kit.handles(request) ? kit.api.fetch(request, { clientAddress }) : null)
  );
}
