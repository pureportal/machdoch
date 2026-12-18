import { z } from "zod";
import { cloudId } from "../../../lib/cloud-contract";
import { maximumWebhookPayloadBytes } from "../../../lib/cloud-automation-contract";
import { loopSources } from "../../../lib/cloud-loop-contract";
import { CloudError } from "../access";
import { readRawBody } from "../request-body";
import type { CloudRuntime } from "../runtime";

const sourceSchema = z.enum(loopSources);
const secretSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, "Source is unavailable.");

export async function handleLoopSourceEvent(
  runtime: CloudRuntime,
  request: Request,
  path: string[],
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
      throw new CloudError(400, "invalid_json", "Send the event as JSON.");
    }
  return Response.json(
    await runtime.automations.sources.receive(
      cloudId.parse(path[2]),
      sourceSchema.parse(path[3]),
      secretSchema.parse(path[4]),
      payload,
    ),
    { status: 202 },
  );
}
