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
import { chatsContract } from "../../contract/chats";
import type { CloudActor } from "../../lib/cloud-contract";
import type { ChatSubmission } from "../cloud/ai/chat-store";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  ifMatchRevision,
  revisionEtag,
} from "../pureportal/context";

const chatCursor = z.object({ beforeId: z.uuid() });

export async function chatPage(
  runtime: CloudRuntime,
  actor: CloudActor,
  input: { cursor?: string | undefined; limit: number },
) {
  const rows = await runtime.chat.store.list(actor, {
    beforeId: decodeCursor(input.cursor, chatCursor)?.beforeId,
    limit: input.limit + 1,
  });
  const items = rows.slice(0, input.limit);
  return {
    items,
    nextCursor:
      rows.length > input.limit
        ? encodeCursor({ beforeId: items.at(-1)!.id })
        : null,
  };
}

export function chatsRouter(runtime: CloudRuntime) {
  const api = implement(chatsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { store, handoffs, actions } = runtime.chat;
  const submitted = (context: ApiContext, submission: ChatSubmission) => {
    runtime.inference.worker.wake();
    setLocation(context, `/api/v1/chats/${submission.chatId}`);
    return submission;
  };
  const retried = (submission: ChatSubmission) => {
    runtime.inference.worker.wake();
    return submission;
  };
  return implement(chatsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(({ input, context }) =>
        chatPage(runtime, cloudActorOf(context), input),
      ),
      get: api.get.handler(async ({ input, context }) => {
        const detail = await store.get(
          cloudActorOf(context),
          input.chatId,
          input.beforeSequence,
        );
        setEtag(context, revisionEtag(detail.chat.revision));
        return detail;
      }),
      start: api.start.handler(async ({ input, context }) =>
        submitted(
          context,
          await store.submit(cloudActorOf(context), commandKey(context), {
            ...input,
            chatId: null,
            revision: null,
          }),
        ),
      ),
      send: api.send.handler(
        async ({ input: { chatId, ...message }, context }) =>
          submitted(
            context,
            await store.submit(cloudActorOf(context), commandKey(context), {
              ...message,
              chatId,
              revision: ifMatchRevision(context),
            }),
          ),
      ),
      update: api.update.handler(
        async ({ input: { chatId, ...change }, context }) => {
          const updated = await store.update(
            cloudActorOf(context),
            commandKey(context),
            chatId,
            { ...change, revision: ifMatchRevision(context) },
          );
          setEtag(context, revisionEtag(updated.revision));
          return updated;
        },
      ),
      sessions: api.sessions.handler(({ context }) =>
        store.sessions(cloudActorOf(context)),
      ),
      handoffOptions: api.handoffOptions.handler(({ input, context }) =>
        handoffs.options(cloudActorOf(context), input.turnId),
      ),
      startHandoff: api.startHandoff.handler(async ({ input, context }) => {
        const started = await handoffs.start(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/runs/${started.runId}`);
        return started;
      }),
      decideAction: api.decideAction.handler(({ input, context }) => {
        const actor = cloudActorOf(context);
        return input.decision === "apply"
          ? actions.apply(actor, input.turnId, input.actionId)
          : actions.dismiss(actor, input.turnId, input.actionId);
      }),
      retry: api.retry.handler(
        async ({ input: { turnId, ...choice }, context }) =>
          retried(
            await store.retry(
              cloudActorOf(context),
              commandKey(context),
              turnId,
              {
                ...choice,
                revision: ifMatchRevision(context),
              },
            ),
          ),
      ),
      cancel: api.cancel.handler(({ input, context }) =>
        store.cancel(
          cloudActorOf(context),
          commandKey(context),
          input.turnId,
          input.requestId,
        ),
      ),
    });
}
