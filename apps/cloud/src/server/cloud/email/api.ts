import { cloudId, type CloudActor } from "../../../lib/cloud-contract";
import {
  emailSettingsInputSchema,
  emailConnectionCheckSchema,
} from "../../../lib/cloud-email-contract";
import { CloudError, checkRevision } from "../access";
import { readBody } from "../request-body";
import type { CloudRuntime } from "../runtime";
import { MailDeliveryError, verifySmtpConnection } from "./smtp";

const activeConnectionChecks = new Set<string>();

export async function handleEmailSettingsApi(
  runtime: CloudRuntime,
  request: Request,
  actor: CloudActor,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const service = runtime.emailSettings;
  if (request.method === "GET" && path === "/api/v1/email-settings")
    return Response.json(await service.get(actor));
  if (request.method === "PATCH" && path === "/api/v1/email-settings") {
    const key = cloudId.parse(request.headers.get("idempotency-key"));
    return Response.json(
      await service.save(
        actor,
        key,
        await readBody(request, emailSettingsInputSchema),
      ),
    );
  }
  if (request.method === "POST" && path === "/api/v1/email-settings/verify") {
    const input = await readBody(request, emailConnectionCheckSchema);
    const connection = await service.connection(actor, input.revision);
    if (
      activeConnectionChecks.size >= 2 ||
      activeConnectionChecks.has(actor.organizationId)
    )
      throw new CloudError(
        429,
        "email_check_busy",
        "An email connection check is already running. Try again shortly.",
      );
    activeConnectionChecks.add(actor.organizationId);
    try {
      await verifySmtpConnection(connection, request.signal);
    } catch (error) {
      if (!(error instanceof MailDeliveryError)) throw error;
      const messages = {
        authentication:
          "The email server rejected the credentials. Check the username and password.",
        connection:
          "The email server could not be reached securely. Check the host, port and TLS settings.",
        timeout:
          "The email connection timed out. Check the server and try again.",
        recipient:
          "The email server rejected the address. Check the sender address.",
        failed:
          "The email connection failed. Check the settings and try again.",
      };
      throw new CloudError(
        422,
        "email_connection_failed",
        messages[error.code],
      );
    } finally {
      activeConnectionChecks.delete(actor.organizationId);
    }
    const current = await service.get(actor);
    checkRevision(current.settings?.revision ?? 0, input.revision);
    return Response.json({ ok: true });
  }
  throw new CloudError(404, "not_found", "Email settings are unavailable.");
}
