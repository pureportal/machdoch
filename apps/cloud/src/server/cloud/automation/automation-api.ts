import { maximumWebhookPayloadBytes } from "../../../lib/cloud-automation-contract";
import { readRawBody } from "../request-body";
import type { CloudRuntime } from "../runtime";

export async function handleAutomationWebhook(
  runtime: CloudRuntime,
  request: Request,
  receiverId: string,
): Promise<Response> {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const body = request.body
    ? await readRawBody(request, maximumWebhookPayloadBytes)
    : Buffer.alloc(0);
  const { runId } = await runtime.automations.service.receiveWebhook(
    receiverId,
    request.headers,
    body.toString("utf8"),
  );
  return runId
    ? Response.json({ runId }, { status: 202 })
    : new Response(null, { status: 204 });
}
