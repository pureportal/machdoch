import { implement } from "@orpc/server";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import { administrationContract } from "../../contract/administration";
import type { CloudActor } from "../../lib/cloud-contract";
import { organizationUpdateSchema } from "../../lib/cloud-administration-contract";
import { permissionOfApi } from "../../lib/cloud-permissions";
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
  memberView,
  myAccessView,
  organizationView,
  roleView,
} from "../views/administration";

export function administrationRouter(runtime: CloudRuntime) {
  const api = implement(administrationContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { origin } = runtime;
  const withEtag = <Value>(
    context: ApiContext,
    revision: number,
    value: Value,
  ) => {
    setEtag(context, revisionEtag(revision));
    return value;
  };
  const organization = async (context: ApiContext, organizationId: string) => {
    const actor = cloudActorOf(context);
    if (organizationId !== actor.organizationId)
      throw new ApiError("not_found", "Organization is unavailable.");
    return runtime.administration.organization(actor);
  };
  const role = async (actor: CloudActor, key: string) => {
    const found = (await runtime.roles.list(actor)).find(
      (entry) => entry.key === key,
    );
    if (!found) throw new ApiError("not_found", "Role is unavailable.");
    return found;
  };
  return implement(administrationContract)
    .$context<ApiContext>()
    .router({
      getMyAccess: api.getMyAccess.handler(async ({ context }) => {
        const actor = cloudActorOf(context);
        return myAccessView(actor, await runtime.roles.mine(actor));
      }),
      getOrganization: api.getOrganization.handler(
        async ({ input, context }) => {
          const current = await organization(context, input.organizationId);
          return withEtag(
            context,
            current.revision,
            organizationView(origin, current),
          );
        },
      ),
      updateOrganization: api.updateOrganization.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await organization(context, input.organizationId);
          await runtime.administration.updateOrganization(
            actor,
            commandKey(context),
            organizationUpdateSchema.parse({
              revision: expectedRevision(context, current.revision),
              name: input.title ?? current.name,
              brand: input.brand ?? current.brand,
              logoDark:
                input.logoDark === undefined
                  ? current.logoDark
                  : input.logoDark,
              logoLight:
                input.logoLight === undefined
                  ? current.logoLight
                  : input.logoLight,
            }),
          );
          const updated = await runtime.administration.organization(actor);
          return withEtag(
            context,
            updated.revision,
            organizationView(origin, updated),
          );
        },
      ),
      listMembers: api.listMembers.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.administration.members(cloudActorOf(context))).map(
            (member) => memberView(origin, member),
          ),
          input,
        ),
      ),
      updateMember: api.updateMember.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await runtime.administration.member(
          actor,
          input.memberId,
        );
        await runtime.administration.updateMember(
          actor,
          commandKey(context),
          current.id,
          {
            revision: expectedRevision(context, current.revision),
            role: input.role ?? current.role,
            active: input.active ?? current.active,
            ...(input.teamIds ? { teamIds: input.teamIds } : {}),
          },
        );
        const updated = await runtime.administration.member(actor, current.id);
        return withEtag(context, updated.revision, memberView(origin, updated));
      }),
      listRoles: api.listRoles.handler(async ({ input, context }) =>
        pageOfList(
          (await runtime.roles.list(cloudActorOf(context))).map((entry) =>
            roleView(origin, entry),
          ),
          input,
        ),
      ),
      createRole: api.createRole.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { key } = await runtime.roles.create(actor, commandKey(context), {
          name: input.title,
          description: input.description,
          scope: input.scope,
          permissions: input.permissions.map(permissionOfApi),
        });
        const created = await role(actor, key);
        setLocation(context, `/api/v1/roles/${key}`);
        return withEtag(context, created.revision, roleView(origin, created));
      }),
      updateRole: api.updateRole.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await role(actor, input.roleId);
        await runtime.roles.update(actor, commandKey(context), current.key, {
          revision: expectedRevision(context, current.revision),
          name: input.title ?? current.name,
          description: input.description ?? current.description,
          scope: input.scope ?? current.scope,
          permissions:
            input.permissions?.map(permissionOfApi) ?? current.permissions,
        });
        const updated = await role(actor, current.key);
        return withEtag(context, updated.revision, roleView(origin, updated));
      }),
      deleteRole: api.deleteRole.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const current = await role(actor, input.roleId);
        await runtime.roles.remove(
          actor,
          current.key,
          expectedRevision(context, current.revision),
        );
      }),
    });
}
