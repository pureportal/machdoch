import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { cyclesContract } from "../../contract/cycles";
import type { CloudCycle } from "../../lib/cloud-contract";
import type { CycleCommand } from "../../lib/cloud-cycle-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import { cycleDetailView, cycleView } from "../views/cycles";

export function cyclesRouter(runtime: CloudRuntime) {
  const api = implement(cyclesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  const respond = (context: ApiContext, cycle: CloudCycle) => {
    setEtag(context, revisionEtag(cycle.revision));
    return cycleView(origin, cycle);
  };
  const act = async (
    context: ApiContext,
    cycleId: string,
    command: (revision: number) => CycleCommand,
  ) => {
    const actor = cloudActorOf(context);
    const { cycle } = await runtime.cycles.get(actor, cycleId);
    await runtime.cycles.act(
      actor,
      commandKey(context),
      cycle.id,
      command(expectedRevision(context, cycle.revision)),
    );
    return respond(context, (await runtime.cycles.get(actor, cycle.id)).cycle);
  };
  return implement(cyclesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (
            await runtime.cycles.list(
              cloudActorOf(context),
              input.teamId ?? null,
            )
          )
            .filter((cycle) => !input.status || cycle.status === input.status)
            .map((cycle) => cycleView(origin, cycle)),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) => {
        const detail = await runtime.cycles.get(
          cloudActorOf(context),
          input.cycleId,
        );
        setEtag(context, revisionEtag(detail.cycle.revision));
        return cycleDetailView(origin, detail);
      }),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await runtime.planning.createCycle(
          actor,
          commandKey(context),
          {
            teamId: input.teamId,
            name: input.title,
            startsOn: input.startsOn,
            endsOn: input.endsOn,
            timezone: input.timeZone,
            capacity: input.capacity,
          },
        );
        setLocation(context, `/api/v1/cycles/${id}`);
        return respond(context, (await runtime.cycles.get(actor, id)).cycle);
      }),
      burnup: api.burnup.handler(async ({ input, context }) => ({
        cycleId: input.cycleId,
        points: await runtime.cycles.burnup(
          cloudActorOf(context),
          input.cycleId,
        ),
      })),
      start: api.start.handler(({ input, context }) =>
        act(context, input.cycleId, (revision) => ({
          kind: "start",
          revision,
        })),
      ),
      close: api.close.handler(({ input, context }) =>
        act(context, input.cycleId, (revision) => ({
          kind: "close",
          revision,
          carryoverCycleId: input.carryoverCycleId,
        })),
      ),
    });
}
