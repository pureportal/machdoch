import { implement } from "@orpc/server";
import { guard, setEtag, setLocation, type ApiContext } from "@pureportal/api";
import { projectsContract } from "../../contract/projects";
import type { CloudProject } from "../../lib/cloud-contract";
import type { CloudMilestone } from "../../lib/cloud-milestone-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";
import {
  milestoneView,
  projectUpdateView,
  projectView,
} from "../views/projects";

export function projectsRouter(runtime: CloudRuntime) {
  const api = implement(projectsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  const respondProject = (context: ApiContext, project: CloudProject) => {
    setEtag(context, revisionEtag(project.revision));
    return projectView(origin, project);
  };
  const respondMilestone = (context: ApiContext, milestone: CloudMilestone) => {
    setEtag(context, revisionEtag(milestone.revision));
    return milestoneView(origin, milestone);
  };
  const present = <Value>(value: Value | undefined, current: Value) =>
    value === undefined ? current : value;
  return implement(projectsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          (
            await runtime.projects.list(
              cloudActorOf(context),
              input.teamId ?? null,
            )
          )
            .filter(
              (project) => !input.status || project.status === input.status,
            )
            .map((project) => projectView(origin, project)),
          input,
        ),
      ),
      get: api.get.handler(async ({ input, context }) =>
        respondProject(
          context,
          await runtime.projects.get(cloudActorOf(context), input.projectId),
        ),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { title, ...fields } = input;
        const { id } = await runtime.projects.create(
          actor,
          commandKey(context),
          { ...fields, name: title },
        );
        setLocation(context, `/api/v1/projects/${id}`);
        return respondProject(context, await runtime.projects.get(actor, id));
      }),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.projects.get(actor, input.projectId);
        await runtime.projects.update(actor, commandKey(context), current.id, {
          revision: expectedRevision(context, current.revision),
          name: input.title ?? current.name,
          description: input.description ?? current.description,
          status: input.status ?? current.status,
          statusId: input.statusId,
          updateCadence: input.updateCadence,
          leadId: present(input.leadId, current.leadId),
          startsOn: present(input.startsOn, current.startsOn),
          targetOn: present(input.targetOn, current.targetOn),
        });
        return respondProject(
          context,
          await runtime.projects.get(actor, current.id),
        );
      }),
      listMilestones: api.listMilestones.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await runtime.projects.get(actor, input.projectId);
        return pageOfList(
          (await runtime.milestones.list(actor, input.projectId)).map(
            (milestone) => milestoneView(origin, milestone),
          ),
          input,
        );
      }),
      getMilestone: api.getMilestone.handler(async ({ input, context }) =>
        respondMilestone(
          context,
          await runtime.milestones.get(
            cloudActorOf(context),
            input.milestoneId,
          ),
        ),
      ),
      createMilestone: api.createMilestone.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const { id } = await runtime.milestones.create(
            actor,
            commandKey(context),
            input.projectId,
            { name: input.title, targetOn: input.targetOn },
          );
          setLocation(context, `/api/v1/milestones/${id}`);
          return respondMilestone(
            context,
            await runtime.milestones.get(actor, id),
          );
        },
      ),
      updateMilestone: api.updateMilestone.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await runtime.milestones.get(
            actor,
            input.milestoneId,
          );
          await runtime.milestones.update(
            actor,
            commandKey(context),
            current.id,
            {
              revision: expectedRevision(context, current.revision),
              name: input.title ?? current.name,
              targetOn: present(input.targetOn, current.targetOn),
              completed: input.completed ?? current.completed,
            },
          );
          return respondMilestone(
            context,
            await runtime.milestones.get(actor, current.id),
          );
        },
      ),
      deleteMilestone: api.deleteMilestone.handler(
        async ({ input, context }) => {
          await runtime.milestones.remove(
            cloudActorOf(context),
            input.milestoneId,
          );
        },
      ),
      listUpdates: api.listUpdates.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const updates = input.projectId
          ? await runtime.projectUpdates.list(actor, input.projectId)
          : await runtime.projectUpdates.feed(actor);
        return pageOfList(
          updates.map((update) => projectUpdateView(origin, update)),
          input,
        );
      }),
      listUpdateDrafts: api.listUpdateDrafts.handler(
        async ({ input, context }) =>
          pageOfList(
            (
              await runtime.projectUpdates.drafts(
                cloudActorOf(context),
                input.projectId,
              )
            ).map((update) => projectUpdateView(origin, update)),
            input,
          ),
      ),
      getUpdate: api.getUpdate.handler(async ({ input, context }) =>
        projectUpdateView(
          origin,
          await runtime.projectUpdates.get(
            cloudActorOf(context),
            input.updateId,
          ),
        ),
      ),
      createUpdate: api.createUpdate.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { projectId, ...content } = input;
        const { id } = await runtime.projectUpdates.create(
          actor,
          commandKey(context),
          projectId,
          content,
        );
        setLocation(context, `/api/v1/project-updates/${id}`);
        return projectUpdateView(
          origin,
          await runtime.projectUpdates.get(actor, id),
        );
      }),
      publishUpdate: api.publishUpdate.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { updateId, ...content } = input;
        await runtime.projectUpdates.publish(
          actor,
          commandKey(context),
          updateId,
          content,
        );
        return projectUpdateView(
          origin,
          await runtime.projectUpdates.get(actor, updateId),
        );
      }),
      deleteUpdateDraft: api.deleteUpdateDraft.handler(
        async ({ input, context }) => {
          await runtime.projectUpdates.discard(
            cloudActorOf(context),
            input.updateId,
          );
        },
      ),
    });
}
