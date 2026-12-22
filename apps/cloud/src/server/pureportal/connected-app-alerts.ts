import type { AuthorizationServer } from "@pureportal/oauth";
import type { AuditAlert, AuditEvent } from "@pureportal/server";
import type { CloudDatabase } from "../cloud/database";
import { notifyConnectedApp } from "../cloud/notifications";

const details: Record<AuditAlert, (tool: string) => string> = {
  first_call: (tool) => `Called ${tool} for the first time.`,
  call_spike: () => "Made far more calls today than usual.",
  write_spike: () => "Made far more changes today than usual.",
};

export async function notifyConnectedAppAlert(
  database: CloudDatabase,
  authorizationServer: AuthorizationServer,
  alert: AuditAlert,
  event: AuditEvent,
): Promise<void> {
  const organizationId = event.tenantId;
  if (!organizationId) return;
  const app = (await authorizationServer.connectedApps(event.userId)).find(
    (connected) => connected.id === event.grantId,
  );
  if (!app) return;
  await database.transaction((sql) =>
    notifyConnectedApp(sql, {
      organizationId,
      userId: event.userId,
      connectionId: app.id,
      alert,
      name: app.name,
      detail: details[alert](event.tool),
    }),
  );
}
