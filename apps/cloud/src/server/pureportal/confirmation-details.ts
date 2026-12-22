import type { Actor } from "@pureportal/api";
import type { ConfirmationDetails } from "@pureportal/server";
import type { CloudActor } from "../../lib/cloud-contract";
import type { ReleasePost } from "../../lib/cloud-release-contract";
import { isCloudError } from "../cloud/access";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorFor } from "./context";

const HIDDEN = new Set([403, 404]);
const NOT_LAUNCHED = new Set([
  "scheduled",
  "publishing",
  "published",
  "failed",
]);

async function found<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (isCloudError(error) && HIDDEN.has(error.status)) return null;
    throw error;
  }
}

function channel(post: ReleasePost): string {
  return `${post.channelName} (${post.channelKind})`;
}

function withActor(
  key: string,
  details: (id: string, actor: CloudActor) => Promise<string[]>,
): ConfirmationDetails {
  return async (input: Record<string, unknown>, actor: Actor) => {
    const id = input[key];
    return typeof id === "string" && actor.tenantId
      ? details(id, cloudActorFor(actor))
      : [];
  };
}

export function confirmationDetails(
  runtime: CloudRuntime,
): Record<string, ConfirmationDetails> {
  const { releases } = runtime.releases;
  const { pullRequests } = runtime.git;
  const postChannel = withActor("postId", async (postId, actor) => {
    const post = await found(releases.post(actor, postId));
    return post ? [`Channel: ${channel(post)}`] : [];
  });
  const pullRequest = withActor(
    "pullRequestId",
    async (pullRequestId, actor) => {
      const request = await found(pullRequests.get(actor, pullRequestId));
      return request
        ? [
            `Pull request: ${request.repository}#${request.number} ${request.title}`,
          ]
        : [];
    },
  );
  return {
    launch_release: withActor("releaseId", async (releaseId, actor) => {
      const release = await found(releases.get(actor, releaseId));
      const channels = (release?.posts ?? [])
        .filter((post) => !NOT_LAUNCHED.has(post.state))
        .map(channel);
      return channels.length ? [`Channels: ${channels.join(", ")}`] : [];
    }),
    schedule_release_post: postChannel,
    publish_release_post: postChannel,
    retry_release_post: postChannel,
    comment_on_pull_request: pullRequest,
    review_pull_request: pullRequest,
  };
}
