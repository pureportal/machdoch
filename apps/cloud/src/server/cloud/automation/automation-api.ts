import { z } from "zod";
import { maximumWebhookPayloadBytes } from "../../../lib/cloud-automation-contract";
import { CloudError } from "../access";
import { readRawBody } from "../request-body";
import type { CloudRuntime } from "../runtime";

const webhookTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, "Webhook is unavailable.");

export async function handleAutomationWebhook(
  runtime: CloudRuntime,
  request: Request,
  token: string,
): Promise<Response> {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const body = request.body
    ? await readRawBody(request, maximumWebhookPayloadBytes)
    : Buffer.alloc(0);
  let payload: unknown = {};
  if (body.length)
    try {
      payload = JSON.parse(body.toString("utf8"));
    } catch {
      throw new CloudError(
        400,
        "invalid_json",
        "Send the webhook payload as JSON.",
      );
    }
  return Response.json(
    await runtime.automations.service.receiveWebhook(
      webhookTokenSchema.parse(token),
      payload,
    ),
    { status: 202 },
  );
}
