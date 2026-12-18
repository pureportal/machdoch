import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { pullRequestsContract } from "../../contract/pull-requests";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function pullRequestsRouter(runtime: CloudRuntime) {
  const api = implement(pullRequestsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { pullRequests, reviewGuides, delivery } = runtime.git;
  return implement(pullRequestsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (await pullRequests.list(cloudActorOf(context), input.stage))
            .pullRequests,
          input,
        ),
      ),
      reviewInbox: api.reviewInbox.handler(({ context }) =>
        pullRequests.reviews(cloudActorOf(context)),
      ),
      get: api.get.handler(({ input, context }) =>
        pullRequests.details(cloudActorOf(context), input.pullRequestId),
      ),
      files: api.files.handler(async ({ input, context }) =>
        pageOfList(
          await pullRequests.files(cloudActorOf(context), input.pullRequestId),
          input,
        ),
      ),
      getReviewGuide: api.getReviewGuide.handler(({ input, context }) =>
        reviewGuides.get(cloudActorOf(context), input.pullRequestId),
      ),
      startReviewGuide: api.startReviewGuide.handler(
        ({ input: { pullRequestId, ...choice }, context }) =>
          reviewGuides.start(
            cloudActorOf(context),
            commandKey(context),
            pullRequestId,
            choice,
          ),
      ),
      fix: api.fix.handler(({ input, context }) =>
        runtime.execution.pullRequestFixes.start(
          cloudActorOf(context),
          commandKey(context),
          input.pullRequestId,
          input.task,
        ),
      ),
      merge: api.merge.handler(
        ({ input: { pullRequestId, ...merge }, context }) =>
          pullRequests.merge(cloudActorOf(context), pullRequestId, merge),
      ),
      close: api.close.handler(({ input, context }) =>
        pullRequests.close(cloudActorOf(context), input.pullRequestId),
      ),
      setAutoMerge: api.setAutoMerge.handler(
        async ({ input: { pullRequestId, ...autoMerge }, context }) => {
          const actor = cloudActorOf(context);
          await pullRequests.setAutoMerge(actor, pullRequestId, autoMerge);
          return pullRequests.get(actor, pullRequestId);
        },
      ),
      updateBranch: api.updateBranch.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await pullRequests.updateBranch(
          actor,
          input.pullRequestId,
          input.headSha,
        );
        return pullRequests.get(actor, input.pullRequestId);
      }),
      retarget: api.retarget.handler(({ input, context }) =>
        pullRequests.retarget(
          cloudActorOf(context),
          input.pullRequestId,
          input.baseRef,
        ),
      ),
      createIssue: api.createIssue.handler(async ({ input, context }) => {
        const created = await pullRequests.createIssue(
          cloudActorOf(context),
          input.pullRequestId,
        );
        setLocation(context, `/api/v1/issues/${created.issueId}`);
        return created;
      }),
      comment: api.comment.handler(({ input, context }) =>
        pullRequests.comment(
          cloudActorOf(context),
          input.pullRequestId,
          input.body,
        ),
      ),
      review: api.review.handler(({ input, context }) =>
        pullRequests.review(cloudActorOf(context), input.pullRequestId, {
          decision: input.decision,
          body: input.body,
        }),
      ),
      issueActivity: api.issueActivity.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        return {
          pullRequests: await pullRequests.forIssue(actor, input.issueId),
          commits: await pullRequests.issueCommits(actor, input.issueId),
        };
      }),
      issueDelivery: api.issueDelivery.handler(({ input, context }) =>
        delivery.read(cloudActorOf(context), input.issueId),
      ),
    });
}
