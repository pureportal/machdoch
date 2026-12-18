import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { pokerContract } from "../../contract/poker";
import type { PokerCommand } from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { pokerRoundView } from "../views/poker";

export function pokerRouter(runtime: CloudRuntime) {
  const api = implement(pokerContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  const respond = async (context: ApiContext, roundId: string) => {
    const round = await runtime.poker.get(cloudActorOf(context), roundId);
    setEtag(context, revisionEtag(round.revision));
    return pokerRoundView(origin, round);
  };
  const act = async (
    context: ApiContext,
    roundId: string,
    command: (revision: number) => PokerCommand,
  ) => {
    const actor = cloudActorOf(context);
    const round = await runtime.poker.get(actor, roundId);
    await runtime.poker.act(
      actor,
      commandKey(context),
      round.id,
      command(expectedRevision(context, round.revision)),
    );
    return respond(context, round.id);
  };
  const simple =
    (kind: "reveal" | "restart" | "close" | "takeover") =>
    ({ input, context }: { input: { roundId: string }; context: ApiContext }) =>
      act(context, input.roundId, (revision) => ({ kind, revision }));
  return implement(pokerContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const rounds = await runtime.poker.list(actor, input.issueId);
        return pageOfList(
          await Promise.all(
            rounds.map(async (round) =>
              pokerRoundView(origin, await runtime.poker.get(actor, round.id)),
            ),
          ),
          input,
        );
      }),
      get: api.get.handler(({ input, context }) =>
        respond(context, input.roundId),
      ),
      start: api.start.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const issue = await runtime.planning.getIssue(actor, input.issueId);
        const { id } = await runtime.poker.create(
          actor,
          commandKey(context),
          issue.id,
          expectedRevision(context, issue.revision),
        );
        setLocation(context, `/api/v1/poker-rounds/${id}`);
        return respond(context, id);
      }),
      vote: api.vote.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const round = await runtime.poker.get(actor, input.roundId);
        await runtime.poker.vote(
          actor,
          commandKey(context),
          round.id,
          expectedRevision(context, round.revision),
          input.card,
        );
        return respond(context, round.id);
      }),
      reveal: api.reveal.handler(simple("reveal")),
      restart: api.restart.handler(simple("restart")),
      close: api.close.handler(simple("close")),
      takeOver: api.takeOver.handler(simple("takeover")),
      decide: api.decide.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const round = await runtime.poker.get(actor, input.roundId);
        const issue = await runtime.planning.getIssue(actor, round.issueId);
        return act(context, round.id, (revision) => ({
          kind: "decide",
          revision,
          issueRevision: issue.revision,
          card: input.card,
          rationale: input.rationale,
        }));
      }),
    });
}
