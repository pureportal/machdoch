import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { attachmentsContract } from "../../contract/attachments";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function attachmentsRouter(runtime: CloudRuntime) {
  const api = implement(attachmentsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { attachments } = runtime;
  return implement(attachmentsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          await attachments.list(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      createUploadLink: api.createUploadLink.handler(
        async ({ input, context }) => {
          const link = await attachments.createUploadLink(
            cloudActorOf(context),
            input.issueId,
          );
          return {
            url: `${runtime.origin}/api/v1/attachment-uploads/${link.token}`,
            expiresAt: link.expiresAt,
          };
        },
      ),
      remove: api.remove.handler(async ({ input, context }) => {
        await attachments.remove(cloudActorOf(context), input.attachmentId);
      }),
    });
}
