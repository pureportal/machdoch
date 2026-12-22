import type { ApiHandler } from "@pureportal/api";
import type { AuthorizationServer } from "@pureportal/oauth";
import {
  createAuditRecorder,
  createMcpEndpoint,
  type AuditStore,
  type McpEndpoint,
} from "@pureportal/server";
import { createPgHandleStore } from "@pureportal/server/pg";
import packageJson from "../../../package.json";
import { SLUG, TITLE } from "../../contract/shared";
import type { CloudRuntime } from "../cloud/runtime";
import { confirmationDetails } from "./confirmation-details";
import { notifyConnectedAppAlert } from "./connected-app-alerts";
import { memberScopes } from "./organizations";
import { cloudPrompts } from "./prompts";
import { cloudViewTools } from "./view-tools";
import { cloudViews } from "./views";

const instructions =
  "machdoch.cloud plans software work for an organization: teams, issues, labels, projects, cycles and AI tasks that agents run on connected machines. Most list operations take a teamId; issues also have identifiers such as PLAT-12.";

export function cloudMcpEndpoint({
  runtime,
  document,
  api,
  authorizationServer,
  auditStore,
  stateSecret,
}: {
  runtime: CloudRuntime;
  document: object;
  api: ApiHandler;
  authorizationServer: AuthorizationServer;
  auditStore: AuditStore;
  stateSecret: string;
}): McpEndpoint {
  return createMcpEndpoint({
    slug: SLUG,
    title: TITLE,
    version: packageJson.version,
    origin: runtime.origin,
    instructions,
    document,
    api,
    authorizationServer,
    stateSecret,
    handles: createPgHandleStore(runtime.database.pool),
    audit: createAuditRecorder(auditStore, async (alert, event) => {
      console.warn("Unusual MCP activity", {
        alert,
        grantId: event.grantId,
        tool: event.tool,
      });
      await notifyConnectedAppAlert(
        runtime.database,
        authorizationServer,
        alert,
        event,
      ).catch((error: unknown) =>
        console.error("Could not notify the connected app's owner", error),
      );
    }),
    tools: cloudViewTools(runtime.origin),
    views: cloudViews,
    prompts: cloudPrompts,
    confirmationDetails: confirmationDetails(runtime),
    roleScopes: (actor) =>
      actor.tenantId
        ? memberScopes(runtime.database, actor.userId, actor.tenantId)
        : Promise.resolve([]),
  });
}
