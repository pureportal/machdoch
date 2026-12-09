import { OAuthError, type TrustLine } from "@pureportal/oauth";
import { z } from "zod";
import type { CloudActor } from "../../../lib/cloud-contract";
import type { ClientConsent } from "../../../lib/client-consent-contract";
import { CloudError, requireMembership } from "../access";
import { readBody } from "../request-body";
import type { CloudRuntime } from "../runtime";

const decisionSchema = z.strictObject({ approve: z.boolean() });
const requestIdSchema = z.string().min(1).max(200);

function clientHost(trust: TrustLine): string {
  if (trust.kind === "verified") return trust.domain;
  if (trust.kind === "unverified") return trust.redirectHost;
  return "Desktop app";
}

export async function handleClientConsentApi(
  runtime: CloudRuntime,
  request: Request,
  actor: CloudActor,
  path: string[],
): Promise<Response> {
  if (path.length !== 2)
    throw new CloudError(404, "not_found", "Request is unavailable.");
  const requestId = requestIdSchema.parse(path[1]);
  await runtime.database.transaction((sql) =>
    requireMembership(sql, actor, "apps.connect"),
  );
  try {
    if (request.method === "GET") {
      const state = await runtime.identity.oauth.loadConsent(
        requestId,
        actor.userId,
      );
      const consent: ClientConsent =
        state.status === "ready"
          ? {
              status: "ready",
              client: {
                name: state.view.clientName,
                host: clientHost(state.view.trust),
              },
              scopes: state.view.scopes,
            }
          : state;
      return Response.json(consent);
    }
    if (request.method === "POST") {
      const input = await readBody(request, decisionSchema);
      return Response.json({
        redirect: await runtime.identity.oauth.decideConsent({
          requestId,
          userId: actor.userId,
          decision: input.approve ? "allow" : "deny",
          ...(input.approve ? { tenantId: actor.organizationId } : {}),
        }),
      });
    }
  } catch (error) {
    if (error instanceof OAuthError)
      throw new CloudError(error.status, error.code, error.description);
    throw error;
  }
  throw new CloudError(405, "method_not_allowed", "Method is not allowed.");
}
