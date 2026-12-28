import {
  API_PREFIX,
  ApiError,
  createApiHandler,
  type Actor,
  type ApiHandler,
} from "@pureportal/api";
import { createPgIdempotencyStore } from "@pureportal/api/pg";
import type { IntegrationHost } from "@pureportal/host";
import { createIntegrationsRouter } from "@pureportal/host/api";
import { createConnectionsRouter, type McpEndpoint } from "@pureportal/server";
import { createWebhookRouter } from "@pureportal/webhooks";
import { cloudDocument } from "../../contract";
import { cloudEvents } from "../../contract/events";
import { TITLE } from "../../contract/shared";
import type { CloudActor } from "../../lib/cloud-contract";
import { memberOwner } from "../cloud/integrations/cloud-integrations";
import { THIRD_PARTY_PRESETS } from "../cloud/integrations/presets";
import type { CloudRuntime } from "../cloud/runtime";
import { administrationRouter } from "../routers/administration";
import { agentSettingsRouter } from "../routers/agent-settings";
import { aiRouter } from "../routers/ai";
import { attachmentsRouter } from "../routers/attachments";
import { automationsRouter } from "../routers/automations";
import { billingRouter } from "../routers/billing";
import { recipesRouter } from "../routers/recipes";
import { chatsRouter } from "../routers/chats";
import { loopsRouter } from "../routers/loops";
import { productsRouter } from "../routers/products";
import { releasePipelinesRouter } from "../routers/release-pipelines";
import { releasesRouter } from "../routers/releases";
import { aiActivityRouter } from "../routers/ai-activity";
import { commentsRouter } from "../routers/comments";
import { customerRequestsRouter } from "../routers/customer-requests";
import { cyclesRouter } from "../routers/cycles";
import { emailSettingsRouter } from "../routers/email-settings";
import { executionRouter } from "../routers/execution";
import { gitRouter } from "../routers/git";
import { inboxRouter } from "../routers/inbox";
import { initiativesRouter } from "../routers/initiatives";
import { issuesRouter } from "../routers/issues";
import { labelsRouter } from "../routers/labels";
import { notificationSettingsRouter } from "../routers/notification-settings";
import { pokerRouter } from "../routers/poker";
import { preferencesRouter } from "../routers/preferences";
import { projectStatusesRouter } from "../routers/project-statuses";
import { projectsRouter } from "../routers/projects";
import { pullRequestsRouter } from "../routers/pull-requests";
import { pulseRouter } from "../routers/pulse";
import { schedulesRouter } from "../routers/schedules";
import { slasRouter } from "../routers/slas";
import { teamsRouter } from "../routers/teams";
import { viewsRouter } from "../routers/views";
import { cloudMcpEndpoint } from "./mcp";

export interface CloudPurePortal {
  api: ApiHandler;
  mcp: McpEndpoint;
  handles(request: Request): boolean;
}

const instances = new WeakMap<CloudRuntime, Promise<CloudPurePortal>>();

function authSecret(): string {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error("AUTH_SECRET must hold at least 32 bytes.");
  return value;
}

function memberOf(actor: Actor): CloudActor {
  if (!actor.tenantId)
    throw new ApiError("forbidden", "Choose an organization first.");
  return { organizationId: actor.tenantId, userId: actor.userId };
}

function integrationsRouter(runtime: CloudRuntime) {
  const integrations = runtime.integrations.service;
  const disconnect = async (connectionId: string) => {
    await runtime.automations.service.removeForConnection(connectionId);
    return integrations.host.disconnect(connectionId);
  };
  return createIntegrationsRouter({
    host: new Proxy({} as IntegrationHost, {
      get: (_target, key) =>
        key === "disconnect" ? disconnect : Reflect.get(integrations.host, key),
    }),
    presets: THIRD_PARTY_PRESETS,
    ownerOf: (actor) => memberOwner(memberOf(actor)),
    organizationOf: (actor) => integrations.organizationOf(memberOf(actor)),
  });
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
  const authorizationServer = runtime.identity.oauth;
  const auditStore = runtime.identity.auditStore;
  const api = createApiHandler({
    router: {
      teams: teamsRouter(runtime),
      issues: issuesRouter(runtime),
      comments: commentsRouter(runtime),
      attachments: attachmentsRouter(runtime),
      labels: labelsRouter(runtime),
      projects: projectsRouter(runtime),
      projectStatuses: projectStatusesRouter(runtime),
      cycles: cyclesRouter(runtime),
      initiatives: initiativesRouter(runtime),
      poker: pokerRouter(runtime),
      views: viewsRouter(runtime),
      inbox: inboxRouter(runtime),
      preferences: preferencesRouter(runtime),
      administration: administrationRouter(runtime),
      slas: slasRouter(runtime),
      pulse: pulseRouter(runtime),
      ai: aiRouter(runtime),
      notificationSettings: notificationSettingsRouter(runtime),
      customerRequests: customerRequestsRouter(runtime),
      emailSettings: emailSettingsRouter(runtime),
      aiActivity: aiActivityRouter(runtime),
      agentSettings: agentSettingsRouter(runtime),
      schedules: schedulesRouter(runtime),
      automations: automationsRouter(runtime),
      loops: loopsRouter(runtime),
      products: productsRouter(runtime),
      releases: releasesRouter(runtime),
      releasePipelines: releasePipelinesRouter(runtime),
      git: gitRouter(runtime),
      pullRequests: pullRequestsRouter(runtime),
      chats: chatsRouter(runtime),
      execution: executionRouter(runtime),
      webhooks: createWebhookRouter({
        store: runtime.webhooks.service.store,
        events: cloudEvents,
      }),
      integrations: integrationsRouter(runtime),
      recipes: recipesRouter(runtime),
      billing: billingRouter(runtime),
      ...createConnectionsRouter({ authorizationServer, auditStore }),
    },
    origin: runtime.origin,
    title: TITLE,
    document,
    authorizationServer,
    sessionUser: async (request) => {
      const session = await runtime.identity.session(request, { ip: null });
      return session && !session.mfaRequired
        ? {
            userId: session.actor.userId,
            tenantId: session.actor.organizationId,
          }
        : null;
    },
    idempotency: createPgIdempotencyStore(runtime.database.pool),
  });
  return {
    api,
    mcp: cloudMcpEndpoint({
      runtime,
      document,
      api,
      authorizationServer,
      auditStore,
      stateSecret: authSecret(),
    }),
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
    (await runtime.identity.oauth.handle(request, { clientAddress })) ??
    (kit.handles(request) ? kit.api.fetch(request, { clientAddress }) : null)
  );
}
