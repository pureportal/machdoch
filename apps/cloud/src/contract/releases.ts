import { cursorQuery, download, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  channelKinds,
  postStates,
  postUpdateSchema,
  releaseCaptureSchema,
  releaseInputSchema,
  releaseJobKinds,
  releaseStatuses,
  releaseUpdateSchema,
  releaseWriteSchema,
} from "../lib/cloud-release-contract";
import {
  mediaRoles,
  mediaSources,
  mediaUpdateSchema,
  videoInputSchema,
  visualInputSchema,
} from "../lib/cloud-release-media-contract";
import { brand } from "./products";
import {
  optionalFields,
  queryFlag,
  UNTRUSTED,
  untrustedFields,
} from "./shared";

type OperationOptions = Parameters<typeof operation>[0];
type Extras = Omit<
  OperationOptions,
  "method" | "path" | "operationId" | "summary" | "description" | "tag" | "area"
>;

const TAG = "Releases";
const AREA = "releases";

const releaseId = cloudId.describe(
  "Release ID. Find releases with list_releases.",
);
const postId = cloudId.describe("Post ID. Posts are listed on get_release.");
const assetId = cloudId.describe(
  "Asset ID. Find assets with list_release_assets.",
);
const count = z.number().int();
const timestamp = z.iso.datetime();
const postState = z.enum(postStates);
const httpsUrl = z.url({ protocol: /^https$/u }).max(2_000);
const untrusted = z.string().describe(UNTRUSTED);

export const releaseSummary = z.object({
  id,
  productId: id,
  productName: z.string(),
  productKey: z.string(),
  brand,
  version: z.string(),
  name: z.string(),
  status: z.enum(releaseStatuses),
  targetDate: z.iso.date().nullable(),
  nextScheduledAt: timestamp.nullable(),
  publishedAt: timestamp.nullable(),
  channels: z.array(z.object({ kind: z.enum(channelKinds), state: postState })),
  mediaCount: count,
  itemCount: count,
  createdAt: timestamp,
  updatedAt: timestamp,
});

const releasePost = z.object({
  id,
  releaseId: id,
  channelId: id,
  channelKind: z.enum(channelKinds),
  channelName: z.string(),
  state: postState,
  title: z.string(),
  body: untrusted,
  mediaIds: z.array(id),
  link: z.string().nullable(),
  scheduledAt: timestamp.nullable(),
  approvedBy: z.string().nullable(),
  publishedAt: timestamp.nullable(),
  error: untrusted.nullable(),
  revision: count,
  deliveries: z.array(
    z.object({
      target: z.string(),
      state: z.enum(["pending", "published", "failed"]),
      url: z.string().nullable(),
      error: untrusted.nullable(),
      completedAt: timestamp.nullable(),
    }),
  ),
});

export const release = releaseSummary.extend({
  revision: count,
  archived: z.boolean(),
  summary: untrusted,
  notes: untrusted,
  highlights: z.array(
    z.object({ title: z.string(), body: untrusted, issueId: id.nullable() }),
  ),
  since: z.iso.date().nullable(),
  posts: z.array(releasePost),
  items: z.array(
    z.object({
      issueId: id,
      identifier: z.string(),
      title: z.string().describe(UNTRUSTED),
      state: z.string(),
      completedAt: timestamp.nullable(),
      included: z.boolean(),
      pullRequests: z.array(
        z.object({ title: z.string().describe(UNTRUSTED), url: z.string() }),
      ),
    }),
  ),
  jobs: z.array(
    z.object({
      id,
      kind: z.enum(releaseJobKinds),
      state: z.enum(["queued", "running", "waiting", "succeeded", "failed"]),
      detail: z.string(),
      error: untrusted.nullable(),
      chatId: id.nullable(),
      createdAt: timestamp,
      finishedAt: timestamp.nullable(),
    }),
  ),
  canPublish: z.boolean(),
});

const releaseAsset = z.object({
  id,
  productId: id,
  releaseId: id.nullable(),
  kind: z.enum(["image", "video"]),
  role: z.enum(mediaRoles),
  name: z.string(),
  mime: z.string(),
  byteLength: count,
  width: count.nullable(),
  height: count.nullable(),
  durationMs: count.nullable(),
  caption: untrusted,
  altText: untrusted,
  source: z.enum(mediaSources),
  recipe: z
    .union([
      visualInputSchema,
      videoInputSchema.extend({
        clips: z
          .array(
            untrustedFields(videoInputSchema.shape.clips.element, ["caption"]),
          )
          .min(1)
          .max(12),
      }),
    ])
    .nullable(),
  createdAt: timestamp,
});

const releaseAction = (
  path: string,
  operationId: string,
  summary: string,
  description: string,
  extra: Extras = {},
) =>
  operation({
    method: "POST",
    path: `/releases/{releaseId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  });

const postAction = (
  path: string,
  operationId: string,
  summary: string,
  description: string,
  extra: Extras = {},
) =>
  operation({
    method: "POST",
    path: `/release-posts/{postId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
    ...extra,
  });

export const releasesContract = {
  list: operation({
    method: "GET",
    path: "/releases",
    operationId: "list_releases",
    summary: "List releases",
    description:
      "Lists product releases with their status and where they are posted, newest first.",
    tag: TAG,
    area: AREA,
    synonyms: ["changelog", "launches", "announcements"],
  })
    .input(
      z.object({
        productId: cloudId
          .describe("Product ID. Find products with list_products.")
          .optional(),
        archived: queryFlag.optional(),
        ...cursorQuery,
      }),
    )
    .output(page(releaseSummary)),
  get: operation({
    method: "GET",
    path: "/releases/{releaseId}",
    operationId: "get_release",
    summary: "Get a release",
    description:
      "Returns a release with its notes, included issues, social posts and running jobs.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ releaseId }))
    .output(release),
  create: operation({
    method: "POST",
    path: "/releases",
    operationId: "create_release",
    summary: "Create a release",
    description:
      "Starts a release for a product with the issues completed since `since`, or since its previous release.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(releaseInputSchema)
    .output(release),
  update: operation({
    method: "PATCH",
    path: "/releases/{releaseId}",
    operationId: "update_release",
    summary: "Edit a release",
    description:
      "Changes a release's version, notes or highlights. Fields you leave out keep their value.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        releaseId,
        ...optionalFields(releaseUpdateSchema.omit({ revision: true }).shape),
      }),
    )
    .output(release),
  setItems: operation({
    method: "PUT",
    path: "/releases/{releaseId}/items",
    operationId: "set_release_items",
    summary: "Choose a release's issues",
    description: "Leaves the listed issues out of the release notes and posts.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        releaseId,
        excludedIssueIds: z.array(cloudId).max(500),
      }),
    )
    .output(release),
  refreshItems: releaseAction(
    "refresh",
    "refresh_release_items",
    "Refresh a release's issues",
    "Adds issues completed since the release started.",
  )
    .input(z.object({ releaseId }))
    .output(release),
  archive: releaseAction(
    "archive",
    "archive_release",
    "Archive a release",
    "Hides a release from the release list.",
  )
    .input(z.object({ releaseId }))
    .output(release),
  restore: releaseAction(
    "restore",
    "restore_release",
    "Restore a release",
    "Brings an archived release back to the release list.",
  )
    .input(z.object({ releaseId }))
    .output(release),
  launch: releaseAction(
    "launch",
    "launch_release",
    "Launch a release",
    "Publishes every approved post now, or schedules them when at is set.",
    { scope: "mcp:execute", confirm: true, openWorld: true },
  )
    .input(
      z.object({
        releaseId,
        at: z.iso
          .datetime({ offset: true })
          .nullable()
          .default(null)
          .describe("When to publish. Leave out to publish now."),
      }),
    )
    .output(
      z.object({
        launched: count,
        skipped: z.array(
          z.object({ channelName: z.string(), reason: z.string() }),
        ),
      }),
    ),
  write: releaseAction(
    "write",
    "write_release",
    "Draft release notes and posts",
    "Starts an AI job that drafts the notes, posts or both. Follow it in the release's jobs.",
  )
    .input(releaseWriteSchema.extend({ releaseId }))
    .output(release),
  createVisual: releaseAction(
    "visuals",
    "create_release_visual",
    "Create a release image",
    "Renders a branded image from a template and adds it to the release assets.",
    { successStatus: 201 },
  )
    .input(visualInputSchema.extend({ releaseId }))
    .output(releaseAsset),
  previewVisual: releaseAction(
    "visual-previews",
    "preview_release_visual",
    "Preview a release image",
    "Renders a template image without saving it.",
    {
      mcp: "excluded",
      reason: "Returns image bytes for the editor preview.",
      download: ["image/png"],
    },
  )
    .input(visualInputSchema.extend({ releaseId }))
    .output(download),
  createVideo: releaseAction(
    "videos",
    "create_release_video",
    "Create a release video",
    "Queues a video built from release assets. Follow it in the release's jobs.",
  )
    .input(videoInputSchema.extend({ releaseId }))
    .output(release),
  startCapture: releaseAction(
    "captures",
    "start_release_capture",
    "Request screenshots",
    "Returns instructions and an upload link for capturing the listed shots of the product.",
  )
    .input(releaseCaptureSchema.extend({ releaseId }))
    .output(
      z.object({
        prompt: untrusted,
        uploadUrl: z.string(),
        expiresAt: timestamp,
      }),
    ),
  updatePost: operation({
    method: "PATCH",
    path: "/release-posts/{postId}",
    operationId: "update_release_post",
    summary: "Edit a post",
    description:
      "Changes a release post's text, media or link. Fields you leave out keep their value.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        postId,
        ...optionalFields(postUpdateSchema.omit({ revision: true }).shape),
      }),
    )
    .output(releasePost),
  approvePost: postAction(
    "approve",
    "approve_release_post",
    "Approve a post",
    "Marks a draft post ready to publish.",
  )
    .input(z.object({ postId }))
    .output(releasePost),
  reopenPost: postAction(
    "reopen",
    "reopen_release_post",
    "Reopen a post",
    "Moves an approved or failed post back to draft.",
  )
    .input(z.object({ postId }))
    .output(releasePost),
  schedulePost: postAction(
    "schedule",
    "schedule_release_post",
    "Schedule a post",
    "Publishes the post at the given time.",
    { scope: "mcp:execute", confirm: true, openWorld: true },
  )
    .input(z.object({ postId, at: z.iso.datetime({ offset: true }) }))
    .output(releasePost),
  publishPost: postAction(
    "publish",
    "publish_release_post",
    "Publish a post",
    "Posts it to its channel now.",
    { scope: "mcp:execute", confirm: true, openWorld: true },
  )
    .input(z.object({ postId }))
    .output(releasePost),
  retryPost: postAction(
    "retry",
    "retry_release_post",
    "Retry a post",
    "Publishes a failed post again.",
    { scope: "mcp:execute", confirm: true, openWorld: true },
  )
    .input(z.object({ postId }))
    .output(releasePost),
  markPostPublished: postAction(
    "mark-published",
    "mark_release_post_published",
    "Mark a post published",
    "Records a post that was published by hand at the given URL.",
  )
    .input(z.object({ postId, url: httpsUrl }))
    .output(releasePost),
  listAssets: operation({
    method: "GET",
    path: "/release-assets",
    operationId: "list_release_assets",
    summary: "List release assets",
    description:
      "Lists a product's images and videos, or only a release's when releaseId is set.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        productId: cloudId.describe(
          "Product ID. Find products with list_products.",
        ),
        releaseId: releaseId.optional(),
        ...cursorQuery,
      }),
    )
    .output(page(releaseAsset)),
  assetCapabilities: operation({
    method: "GET",
    path: "/release-assets/capabilities",
    operationId: "get_release_asset_capabilities",
    summary: "Check media support",
    description: "Tells whether videos can be rendered.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(z.object({ video: z.boolean() })),
  updateAsset: operation({
    method: "PATCH",
    path: "/release-assets/{assetId}",
    operationId: "update_release_asset",
    summary: "Describe an asset",
    description: "Changes an image's or video's caption and alt text.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ assetId, ...mediaUpdateSchema.partial().shape }))
    .output(releaseAsset),
  deleteAsset: operation({
    method: "DELETE",
    path: "/release-assets/{assetId}",
    operationId: "delete_release_asset",
    summary: "Delete an asset",
    description:
      "Deletes an image or video and removes it from draft posts. Assets in a published post can't be deleted.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ assetId }))
    .output(z.void()),
};
