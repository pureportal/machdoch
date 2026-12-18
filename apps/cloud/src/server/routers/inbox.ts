import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { inboxContract } from "../../contract/inbox";
import type { InboxUpdate } from "../../lib/cloud-inbox-contract";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function inboxRouter(runtime: CloudRuntime) {
  const api = implement(inboxContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const update = async (context: ApiContext, input: InboxUpdate) => {
    const actor = cloudActorOf(context);
    await runtime.inbox.update(actor, input);
    return { unread: await runtime.inbox.unread(actor) };
  };
  return implement(inboxContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.inbox.list(cloudActorOf(context))).filter(
            (entry) => !input.state || entry.read === (input.state === "read"),
          ),
          input,
        ),
      ),
      unread: api.unread.handler(async ({ context }) => ({
        unread: await runtime.inbox.unread(cloudActorOf(context)),
      })),
      markRead: api.markRead.handler(({ input, context }) =>
        update(context, { kind: "read", ids: input.ids, read: input.read }),
      ),
      markAllRead: api.markAllRead.handler(({ context }) =>
        update(context, { kind: "read-all" }),
      ),
      dismiss: api.dismiss.handler(({ input, context }) =>
        update(context, { kind: "dismiss", ids: input.ids }),
      ),
    });
}
