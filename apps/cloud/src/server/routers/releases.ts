import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import * as z from "zod";
import { releasesContract } from "../../contract/releases";
import {
  postUpdateSchema,
  releaseUpdateSchema,
  type PostStateChange,
} from "../../lib/cloud-release-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

const releaseFields = z.object(releaseUpdateSchema.shape);
const postFields = z.object(postUpdateSchema.shape);

type PostChange<Action extends PostStateChange["action"]> = Omit<
  Extract<PostStateChange, { action: Action }>,
  "action" | "revision"
>;

export function releasesRouter(runtime: CloudRuntime) {
  const api = implement(releasesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { releases, media, studio } = runtime.releases;
  const read = async (context: ApiContext, releaseId: string) => {
    const release = await releases.get(cloudActorOf(context), releaseId);
    setEtag(context, revisionEtag(release.revision));
    return release;
  };
  const readPost = async (context: ApiContext, postId: string) => {
    const post = await releases.post(cloudActorOf(context), postId);
    setEtag(context, revisionEtag(post.revision));
    return post;
  };
  const setArchived =
    (archived: boolean) =>
    async ({
      input,
      context,
    }: {
      input: { releaseId: string };
      context: ApiContext;
    }) => {
      const current = await read(context, input.releaseId);
      await releases.archive(cloudActorOf(context), input.releaseId, {
        revision: expectedRevision(context, current.revision),
        archived,
      });
      return read(context, input.releaseId);
    };
  const changePost =
    <Action extends PostStateChange["action"]>(action: Action) =>
    async ({
      input: { postId, ...change },
      context,
    }: {
      input: { postId: string } & PostChange<Action>;
      context: ApiContext;
    }) => {
      const current = await readPost(context, postId);
      const post = await releases.changePost(
        cloudActorOf(context),
        commandKey(context),
        postId,
        {
          ...change,
          action,
          revision: expectedRevision(context, current.revision),
        } as PostStateChange,
      );
      setEtag(context, revisionEtag(post.revision));
      return post;
    };
  return implement(releasesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          await releases.list(cloudActorOf(context), {
            productId: input.productId,
            archived: input.archived ?? false,
          }),
          input,
        ),
      ),
      get: api.get.handler(({ input, context }) =>
        read(context, input.releaseId),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { id } = await releases.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/releases/${id}`);
        return read(context, id);
      }),
      update: api.update.handler(
        async ({ input: { releaseId, ...input }, context }) => {
          const current = await read(context, releaseId);
          await releases.update(
            cloudActorOf(context),
            commandKey(context),
            releaseId,
            releaseFields.parse({
              ...current,
              ...input,
              revision: expectedRevision(context, current.revision),
            }),
          );
          return read(context, releaseId);
        },
      ),
      setItems: api.setItems.handler(async ({ input, context }) => {
        const current = await read(context, input.releaseId);
        await releases.setItems(cloudActorOf(context), input.releaseId, {
          revision: expectedRevision(context, current.revision),
          excludedIssueIds: input.excludedIssueIds,
        });
        return read(context, input.releaseId);
      }),
      refreshItems: api.refreshItems.handler(async ({ input, context }) => {
        await releases.refreshItems(cloudActorOf(context), input.releaseId);
        return read(context, input.releaseId);
      }),
      archive: api.archive.handler(setArchived(true)),
      restore: api.restore.handler(setArchived(false)),
      launch: api.launch.handler(({ input, context }) =>
        releases.launch(
          cloudActorOf(context),
          commandKey(context),
          input.releaseId,
          input.at
            ? { action: "schedule", at: input.at }
            : { action: "publish" },
        ),
      ),
      write: api.write.handler(
        async ({ input: { releaseId, ...input }, context }) => {
          await studio.startWrite(
            cloudActorOf(context),
            commandKey(context),
            releaseId,
            input,
          );
          return read(context, releaseId);
        },
      ),
      createVisual: api.createVisual.handler(
        async ({ input: { releaseId, ...input }, context }) => {
          const visual = await studio.createVisual(
            cloudActorOf(context),
            releaseId,
            input,
          );
          setLocation(context, `/api/v1/release-assets/${visual.id}`);
          return visual;
        },
      ),
      previewVisual: api.previewVisual.handler(
        async ({ input: { releaseId, ...input }, context }) => ({
          headers: {
            "content-type": "image/png",
            "content-disposition": 'inline; filename="preview.png"',
          },
          body: new Blob([
            new Uint8Array(
              await studio.previewVisual(
                cloudActorOf(context),
                releaseId,
                input,
              ),
            ),
          ]).stream(),
        }),
      ),
      createVideo: api.createVideo.handler(
        async ({ input: { releaseId, ...input }, context }) => {
          await studio.queueVideo(
            cloudActorOf(context),
            commandKey(context),
            releaseId,
            input,
          );
          return read(context, releaseId);
        },
      ),
      startCapture: api.startCapture.handler(
        ({ input: { releaseId, ...input }, context }) =>
          studio.startCapture(cloudActorOf(context), releaseId, input),
      ),
      updatePost: api.updatePost.handler(
        async ({ input: { postId, ...input }, context }) => {
          const current = await readPost(context, postId);
          const post = await releases.updatePost(
            cloudActorOf(context),
            commandKey(context),
            postId,
            postFields.parse({
              ...current,
              ...input,
              revision: expectedRevision(context, current.revision),
            }),
          );
          setEtag(context, revisionEtag(post.revision));
          return post;
        },
      ),
      approvePost: api.approvePost.handler(changePost("approve")),
      reopenPost: api.reopenPost.handler(changePost("reopen")),
      schedulePost: api.schedulePost.handler(changePost("schedule")),
      publishPost: api.publishPost.handler(changePost("publish")),
      retryPost: api.retryPost.handler(changePost("retry")),
      markPostPublished: api.markPostPublished.handler(changePost("manual")),
      listAssets: api.listAssets.handler(async ({ input, context }) =>
        pageOfList(
          await media.list(cloudActorOf(context), {
            productId: input.productId,
            releaseId: input.releaseId ?? null,
          }),
          input,
        ),
      ),
      assetCapabilities: api.assetCapabilities.handler(() =>
        studio.capabilities(),
      ),
      updateAsset: api.updateAsset.handler(
        async ({ input: { assetId, ...input }, context }) => {
          const current = await media.get(cloudActorOf(context), assetId);
          return media.update(cloudActorOf(context), assetId, {
            caption: input.caption ?? current.caption,
            altText: input.altText ?? current.altText,
          });
        },
      ),
      deleteAsset: api.deleteAsset.handler(async ({ input, context }) => {
        await media.remove(cloudActorOf(context), input.assetId);
      }),
    });
}
