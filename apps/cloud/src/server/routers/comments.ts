import { implement } from "@orpc/server";
import {
  decodeCursor,
  encodeCursor,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import * as z from "zod";
import { commentsContract } from "../../contract/comments";
import { relayedPrompt } from "../../lib/agent-relay";
import type {
  CloudComment,
  CommentUpdate,
} from "../../lib/cloud-comment-contract";
import type { CloudActor } from "../../lib/cloud-contract";
import { isCloudError } from "../cloud/access";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { commentView } from "../views/comments";

const olderCursor = z.object({ before: z.uuid() });

export function commentsRouter(runtime: CloudRuntime) {
  const api = implement(commentsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const view = (comment: CloudComment) => commentView(runtime.origin, comment);
  const respond = (context: ApiContext, comment: CloudComment) => {
    setEtag(context, revisionEtag(comment.revision));
    return view(comment);
  };
  const change = async (
    context: ApiContext,
    commentId: string,
    update: (revision: number) => CommentUpdate,
  ) => {
    const actor = cloudActorOf(context);
    const current = await runtime.comments.get(actor, commentId);
    await runtime.comments.update(
      actor,
      commandKey(context),
      current.id,
      update(expectedRevision(context, current.revision)),
    );
    return runtime.comments.get(actor, current.id);
  };
  const relay = async (actor: CloudActor, commentId: string) => {
    try {
      await runtime.chat.relays.issueComment(actor, commentId);
      return null;
    } catch (error) {
      if (!isCloudError(error)) throw error;
      return error.message;
    }
  };
  return implement(commentsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) => {
        const rows = await runtime.comments.list(
          cloudActorOf(context),
          input.issueId,
          decodeCursor(input.cursor, olderCursor)?.before ?? null,
          input.limit + 1,
        );
        const items = rows.slice(0, input.limit);
        return {
          items: items.map(view),
          nextCursor:
            rows.length > input.limit
              ? encodeCursor({ before: items.at(-1)!.id })
              : null,
        };
      }),
      get: api.get.handler(async ({ input, context }) =>
        respond(
          context,
          await runtime.comments.get(cloudActorOf(context), input.commentId),
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await runtime.comments.create(
          actor,
          commandKey(context),
          input.issueId,
          input.body,
        );
        const agentError = relayedPrompt(input.body)
          ? await relay(actor, id)
          : null;
        setLocation(context, `/api/v1/comments/${id}`);
        return {
          ...respond(context, await runtime.comments.get(actor, id)),
          agentError,
        };
      }),
      update: api.update.handler(async ({ input, context }) =>
        respond(
          context,
          await change(context, input.commentId, (revision) => ({
            kind: "edit",
            body: input.body,
            revision,
          })),
        ),
      ),
      delete: api.delete.handler(async ({ input, context }) => {
        await change(context, input.commentId, (revision) => ({
          kind: "delete",
          revision,
        }));
      }),
    });
}
