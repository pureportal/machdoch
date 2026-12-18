import { z } from "zod";
import { cloudId, type CloudActor } from "../../../lib/cloud-contract";
import { socialNetworks } from "../../../lib/cloud-release-contract";
import { mediaUploadQuerySchema } from "../../../lib/cloud-release-media-contract";
import { pipelineDeploymentSchema } from "../../../lib/cloud-release-pipeline-contract";
import { hashWebhookToken } from "../automation/automations";
import { CloudError, isCloudError } from "../access";
import { readBody } from "../request-body";
import type { CloudRuntime } from "../runtime";
import type { MediaFile } from "./release-media";

const networkSchema = z.enum(socialNetworks);
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const captureQuerySchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  caption: z.string().trim().max(300).default(""),
});

function fileResponse(file: MediaFile, cache: string): Response {
  const partial = file.start > 0 || file.end < file.total - 1;
  return new Response(file.body, {
    status: partial ? 206 : 200,
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.end - file.start + 1),
      "Accept-Ranges": "bytes",
      "Content-Disposition": `inline; filename="${encodeURIComponent(file.name)}"`,
      "Cache-Control": cache,
      ...(partial
        ? { "Content-Range": `bytes ${file.start}-${file.end}/${file.total}` }
        : {}),
    },
  });
}

function redirect(location: string | URL): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: String(location) },
  });
}

function uploadMime(request: Request): string {
  return (request.headers.get("content-type") ?? "")
    .split(";", 1)[0]!
    .trim()
    .toLowerCase();
}

function requireBody(request: Request): ReadableStream<Uint8Array> {
  if (!request.body)
    throw new CloudError(400, "media_empty", "The file is empty.");
  return request.body;
}

export async function handlePublicReleaseApi(
  runtime: CloudRuntime,
  request: Request,
  path: string[],
): Promise<Response> {
  const { media, studio, deployments } = runtime.releases;
  if (path[0] === "release-pipelines") {
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return Response.json(
      await deployments.ingestWebhook(
        hashWebhookToken(tokenSchema.parse(path[2])),
        await readBody(request, pipelineDeploymentSchema),
      ),
    );
  }
  if (path[0] === "release-media") {
    if (request.method !== "GET")
      return new Response(null, { status: 405, headers: { Allow: "GET" } });
    return fileResponse(
      await media.readShared(
        tokenSchema.parse(path[2]),
        request.headers.get("range"),
      ),
      "public, max-age=3600",
    );
  }
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const query = captureQuerySchema.parse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  return Response.json(
    await studio.receiveCapture(
      tokenSchema.parse(path[1]),
      { ...query, mime: uploadMime(request) },
      requireBody(request),
    ),
    { status: 201 },
  );
}

export function isPublicReleaseRoute(path: string[]): boolean {
  return (
    (path[0] === "release-media" &&
      path[1] === "public" &&
      path.length === 3) ||
    (path[0] === "release-capture" && path.length === 2) ||
    (path[0] === "release-pipelines" &&
      path[1] === "hooks" &&
      path.length === 3)
  );
}

export function isReleaseFileRoute(path: string[], method: string): boolean {
  if (path[0] === "release-assets")
    return (
      (path.length === 1 && method === "POST") ||
      (path.length === 2 && method === "GET")
    );
  return (
    path[0] === "social" &&
    path.length === 3 &&
    (path[2] === "connect" || path[2] === "callback") &&
    method === "GET"
  );
}

async function socialCallback(
  runtime: CloudRuntime,
  actor: CloudActor,
  network: z.infer<typeof networkSchema>,
  url: URL,
): Promise<Response> {
  const target = new URL("/cloud/releases/connections", runtime.origin);
  try {
    const error = url.searchParams.get("error");
    if (error)
      throw new CloudError(
        400,
        "social_denied",
        url.searchParams.get("error_description") ??
          "The sign-in was canceled.",
      );
    await runtime.releases.social.completeConnect(
      actor,
      network,
      z.string().min(1).max(2_000).parse(url.searchParams.get("code")),
      z.string().min(1).max(200).parse(url.searchParams.get("state")),
    );
    target.searchParams.set("connected", network);
  } catch (error) {
    if (!isCloudError(error) && !(error instanceof z.ZodError)) throw error;
    target.searchParams.set(
      "error",
      isCloudError(error)
        ? error.message.slice(0, 200)
        : "The sign-in response was invalid.",
    );
  }
  return redirect(target);
}

export async function handleReleaseFileApi(
  runtime: CloudRuntime,
  request: Request,
  actor: CloudActor,
  path: string[],
): Promise<Response> {
  const { media, social } = runtime.releases;
  const url = new URL(request.url);
  if (path[0] === "social") {
    const network = networkSchema.parse(path[1]);
    return path[2] === "connect"
      ? redirect(await social.startConnect(actor, network))
      : socialCallback(runtime, actor, network, url);
  }
  if (path.length === 2)
    return fileResponse(
      await media.read(
        actor,
        cloudId.parse(path[1]),
        request.headers.get("range"),
      ),
      "private, max-age=300",
    );
  const upload = mediaUploadQuerySchema.parse(
    Object.fromEntries(url.searchParams),
  );
  return Response.json(
    await media.upload(
      actor,
      { productId: upload.productId, releaseId: upload.releaseId ?? null },
      {
        name: upload.name,
        role: upload.role,
        caption: upload.caption,
        mime: uploadMime(request),
      },
      requireBody(request),
    ),
    { status: 201 },
  );
}
