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
import { schedulesContract } from "../../contract/schedules";
import { recurrenceFromApi } from "../../lib/cloud-recurrence-contract";
import {
  scheduleToApi,
  type ScheduleOccurrence,
} from "../../lib/cloud-schedule-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { cursorPosition, pageAfter } from "../pureportal/entities";

const occurrenceCursor = z.object({
  at: z.number().int(),
  revision: z.number().int(),
});
const isoInstant = (value: number) => new Date(value).toISOString();

function occurrenceView({
  accountedThrough: _,
  at,
  completedAt,
  ...occurrence
}: ScheduleOccurrence) {
  return {
    ...occurrence,
    at: isoInstant(at),
    completedAt: completedAt === null ? null : isoInstant(completedAt),
  };
}

export function schedulesRouter(runtime: CloudRuntime) {
  const api = implement(schedulesContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const schedules = runtime.schedules;
  const read = async (context: ApiContext, scheduleId: string) => {
    const schedule = await schedules.get(cloudActorOf(context), scheduleId);
    setEtag(context, revisionEtag(schedule.revision));
    return schedule;
  };
  const respond = async (context: ApiContext, scheduleId: string) =>
    scheduleToApi(await read(context, scheduleId));
  const transition =
    (change: "enabled" | "archived", value: boolean) =>
    async ({
      input,
      context,
    }: {
      input: { scheduleId: string };
      context: ApiContext;
    }) => {
      const actor = cloudActorOf(context);
      const revision = expectedRevision(
        context,
        (await read(context, input.scheduleId)).revision,
      );
      if (change === "enabled")
        await schedules.setEnabled(actor, commandKey(context), input.scheduleId, {
          revision,
          enabled: value,
        });
      else
        await schedules.archive(actor, commandKey(context), input.scheduleId, {
          revision,
          archived: value,
        });
      return respond(context, input.scheduleId);
    };
  return implement(schedulesContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) => {
        const position = cursorPosition(input.cursor);
        const page = pageAfter(
          await schedules.list(cloudActorOf(context), {
            teamId: input.teamId,
            archived: input.archived ?? false,
            offset: position,
            limit: input.limit + 1,
          }),
          position,
          input.limit,
        );
        return { ...page, items: page.items.map(scheduleToApi) };
      }),
      get: api.get.handler(({ input, context }) =>
        respond(context, input.scheduleId),
      ),
      listOccurrences: api.listOccurrences.handler(
        async ({ input, context }) => {
          const after = decodeCursor(input.cursor, occurrenceCursor);
          const rows = await schedules.history(
            cloudActorOf(context),
            input.scheduleId,
            after ? { beforeAt: after.at, beforeRevision: after.revision } : {},
            input.limit + 1,
          );
          const items = rows.slice(0, input.limit);
          const last = items.at(-1);
          return {
            items: items.map(occurrenceView),
            nextCursor:
              rows.length > input.limit && last
                ? encodeCursor({ at: last.at, revision: last.revision })
                : null,
          };
        },
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { id } = await schedules.create(
          cloudActorOf(context),
          commandKey(context),
          { ...input, recurrence: recurrenceFromApi(input.recurrence) },
        );
        setLocation(context, `/api/v1/schedules/${id}`);
        return respond(context, id);
      }),
      update: api.update.handler(
        async ({ input: { scheduleId, recurrence, ...input }, context }) => {
          const current = await read(context, scheduleId);
          await schedules.update(
            cloudActorOf(context),
            commandKey(context),
            scheduleId,
            {
              name: input.name ?? current.name,
              teamId: current.teamId,
              action: input.action ?? current.action,
              recurrence: recurrence
                ? recurrenceFromApi(recurrence)
                : current.recurrence,
              missed: input.missed ?? current.missed,
              catchUpLimit: input.catchUpLimit ?? current.catchUpLimit,
              lookbackHours: input.lookbackHours ?? current.lookbackHours,
              revision: expectedRevision(context, current.revision),
            },
          );
          return respond(context, scheduleId);
        },
      ),
      pause: api.pause.handler(transition("enabled", false)),
      resume: api.resume.handler(transition("enabled", true)),
      archive: api.archive.handler(transition("archived", true)),
      restore: api.restore.handler(transition("archived", false)),
      preview: api.preview.handler(async ({ input, context, signal }) => {
        const result = await runtime.recurrence.preview(
          cloudActorOf(context),
          { ...input, recurrence: recurrenceFromApi(input.recurrence) },
          signal,
        );
        return {
          occurrences: result.occurrences.map(
            ({ at, local, offset, shifted }) => ({
              at: isoInstant(at),
              local,
              offset,
              shifted,
            }),
          ),
          exhausted: result.exhausted,
          waitingForCompletion: result.waitingForCompletion,
        };
      }),
    });
}
