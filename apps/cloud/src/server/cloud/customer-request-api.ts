import { z } from "zod";
import { cloudId } from "../../lib/cloud-contract";
import { maximumWebhookPayloadBytes } from "../../lib/cloud-automation-contract";
import { requestChannels } from "../../lib/cloud-customer-request-contract";
import { CloudError } from "./access";
import { readRawBody } from "./request-body";
import type { CloudRuntime } from "./runtime";

const channelSchema = z.enum(requestChannels);
const secretSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, "Channel is unavailable.");

export function isCustomerRequestIntakeRoute(path: string[]): boolean {
  return (
    path[0] === "customer-requests" && path[1] === "intake" && path.length === 5
  );
}

export async function handleCustomerRequestIntake(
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
      throw new CloudError(400, "invalid_json", "Send the request as JSON.");
    }
  const result = await runtime.customerRequests.receive(
    cloudId.parse(path[2]),
    channelSchema.parse(path[3]),
    secretSchema.parse(path[4]),
    payload,
  );
  return Response.json(result, { status: result.created ? 201 : 200 });
}
