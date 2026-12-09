import { API_PREFIX, createApiHandler, type ApiHandler } from "@pureportal/api";
import { createPgIdempotencyStore } from "@pureportal/api/pg";
import {
  createAuthorizationServer,
  type AuthorizationServer,
} from "@pureportal/oauth";
import { createPgOAuthStore } from "@pureportal/oauth/pg";
import { cloudDocument } from "../../contract";
import { SLUG, TITLE } from "../../contract/shared";
import { isCloudError } from "../cloud/access";
import { cloudCsrfHeader, cloudSessionCookie } from "../cloud/identity";
import type { CloudRuntime } from "../cloud/runtime";
import { cookieValue } from "../request-auth";
import { labelsRouter } from "../routers/labels";

export interface CloudPurePortal {
  origin: string;
  api: ApiHandler;
  authorizationServer: AuthorizationServer;
  handles(request: Request): boolean;
}

const instances = new WeakMap<CloudRuntime, Promise<CloudPurePortal>>();

function authSecret(): string {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error("AUTH_SECRET must hold at least 32 bytes.");
  return value;
}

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
  const authorizationServer = createAuthorizationServer({
    issuer: runtime.origin,
    resourceName: TITLE,
    tokenPrefix: SLUG,
    secret: authSecret(),
    store: createPgOAuthStore(runtime.database.pool),
  });
  const api = createApiHandler({
    router: { labels: labelsRouter(runtime) },
    origin: runtime.origin,
    title: TITLE,
    document,
    authorizationServer,
    sessionUser: async (request) => {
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
  return {
    origin: runtime.origin,
    api,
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

export async function cloudPurePortal(
  runtime: CloudRuntime,
): Promise<CloudPurePortal> {
  const existing = instances.get(runtime);
  if (existing && (await existing).origin === runtime.origin) return existing;
  const created = createCloudPurePortal(runtime);
  instances.set(runtime, created);
  created.catch(() => instances.delete(runtime));
  return created;
}

export async function handlePurePortal(
  runtime: CloudRuntime,
  request: Request,
  clientAddress: string,
): Promise<Response | null> {
  if (!runtime.origin) return null;
  const kit = await cloudPurePortal(runtime);
  if (!kit.handles(request)) return null;
  return kit.api.fetch(request, { clientAddress });
}
