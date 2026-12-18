import { z } from "zod";
import {
  workerArtifactInputSchema,
  workerArtifactChunkSchema,
  workerArtifactIdentitySchema,
} from "../../../lib/cloud-artifact-contract";
import { workerRepositorySchema } from "../../../lib/cloud-repository-contract";
import { cloudId, type CloudActor } from "../../../lib/cloud-contract";
import {
  attemptIdentitySchema,
  workerAcceptSchema,
  workerClaimSchema,
  workerFinishSchema,
  workerActivitySchema,
  workerProgressSchema,
  clientWorkspaceBindingSchema,
} from "@machdoch/fleet-protocol/cloud-execution";
import { workerReviewRequestSchema } from "@machdoch/fleet-protocol/cloud-delivery";
import { bearerToken } from "../../request-auth";
import { CloudError } from "../access";
import { readBody } from "../request-body";
import type { CloudRuntime } from "../runtime";
import {
  taskInferenceInputSchema,
  maximumTaskInferenceRequestBytes,
  taskInferenceReadSchema,
} from "@machdoch/fleet-protocol/cloud-inference";

export async function handleRunnerApi(
  runtime: CloudRuntime,
  request: Request,
): Promise<Response> {
  if (request.method !== "POST")
    throw new CloudError(
      405,
      "method_not_allowed",
      "Runner commands require POST.",
    );
  if (request.headers.has("origin") || request.headers.has("cookie"))
    throw new CloudError(
      403,
      "runner_transport",
      "Use a runner connection without browser credentials.",
    );
  const token = bearerToken(request);
  if (!token)
    throw new CloudError(
      401,
      "runner_authentication",
      "Runner credentials are required.",
    );
  const endpoint = new URL(request.url).pathname;
  const leases = runtime.execution.leases;
  if (endpoint === "/api/v1/runner/registration") {
    await readBody(request, z.strictObject({}));
    return Response.json(
      await runtime.execution.clientWorkspaces.registration(token),
    );
  }
  if (endpoint === "/api/v1/runner/workspace")
    return Response.json(
      await runtime.execution.clientWorkspaces.bind(
        token,
        await readBody(request, clientWorkspaceBindingSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/file-changed") {
    const input = await readBody(
      request,
      z.strictObject({ path: z.string().trim().min(1).max(1024) }),
    );
    return Response.json(
      await runtime.execution.clientWorkspaces.reportFileChange(
        token,
        input.path,
      ),
    );
  }
  if (endpoint === "/api/v1/runner/disconnect") {
    await readBody(request, z.strictObject({}));
    return Response.json(
      await runtime.execution.clientWorkspaces.disconnect(token),
    );
  }
  if (endpoint === "/api/v1/runner/availability") {
    await readBody(request, z.strictObject({}));
    return Response.json(await leases.available(token));
  }
  if (endpoint === "/api/v1/runner/recovery") {
    const input = await readBody(request, workerClaimSchema);
    return Response.json(await leases.recover(token, input.claimId));
  }
  if (endpoint === "/api/v1/runner/artifacts/begin")
    return Response.json(
      await runtime.execution.uploads.begin(
        token,
        await readBody(request, workerArtifactInputSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/artifacts/chunk")
    return Response.json(
      await runtime.execution.uploads.write(
        token,
        await readBody(request, workerArtifactChunkSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/artifacts/complete")
    return Response.json(
      await runtime.execution.uploads.complete(
        token,
        await readBody(request, workerArtifactIdentitySchema),
      ),
    );
  if (endpoint === "/api/v1/runner/artifacts/abandon")
    return Response.json(
      await runtime.execution.uploads.abandon(
        token,
        await readBody(request, workerArtifactIdentitySchema),
      ),
    );
  if (endpoint === "/api/v1/runner/repository")
    return runtime.execution.repositories.transfer(
      token,
      await readBody(request, workerRepositorySchema),
      request.signal,
    );
  if (endpoint === "/api/v1/runner/inference") {
    const result = await runtime.execution.inference.submit(
      token,
      await readBody(
        request,
        taskInferenceInputSchema,
        maximumTaskInferenceRequestBytes,
      ),
    );
    runtime.inference.worker.wake();
    return Response.json(result);
  }
  if (endpoint === "/api/v1/runner/inference/result")
    return Response.json(
      await runtime.execution.inference.get(
        token,
        await readBody(request, taskInferenceReadSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/review") {
    const result = await runtime.execution.reviews.submit(
      token,
      await readBody(request, workerReviewRequestSchema),
    );
    runtime.inference.worker.wake();
    return Response.json(result);
  }
  if (endpoint === "/api/v1/runner/review/result")
    return Response.json(
      await runtime.execution.reviews.result(
        token,
        await readBody(request, workerReviewRequestSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/claims") {
    const input = await readBody(request, workerClaimSchema);
    return Response.json(await leases.claim(token, input.claimId));
  }
  if (endpoint === "/api/v1/runner/accept")
    return Response.json(
      await leases.accept(token, await readBody(request, workerAcceptSchema)),
    );
  if (endpoint === "/api/v1/runner/heartbeat")
    return Response.json(
      await leases.heartbeat(
        token,
        await readBody(request, attemptIdentitySchema),
      ),
    );
  if (endpoint === "/api/v1/runner/progress")
    return Response.json(
      await leases.progress(
        token,
        await readBody(request, workerProgressSchema),
      ),
    );
  if (endpoint === "/api/v1/runner/activity")
    return Response.json(
      await leases.activity(
        token,
        await readBody(request, workerActivitySchema),
      ),
    );
  if (endpoint === "/api/v1/runner/finish")
    return Response.json(
      await leases.finish(token, await readBody(request, workerFinishSchema)),
    );
  throw new CloudError(404, "not_found", "Runner endpoint does not exist.");
}

export function isRunArtifactRoute(path: string[], method: string): boolean {
  return (
    method === "GET" &&
    path[0] === "runs" &&
    path[2] === "artifacts" &&
    path.length === 4
  );
}

export function handleRunArtifactDownload(
  runtime: CloudRuntime,
  request: Request,
  actor: CloudActor,
  path: string[],
): Promise<Response> {
  return runtime.execution.artifacts.download(
    actor,
    cloudId.parse(path[1]),
    cloudId.parse(path[3]),
    request.signal,
  );
}
