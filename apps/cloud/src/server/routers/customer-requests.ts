import { implement } from "@orpc/server";
import { ApiError, guard, setLocation, type ApiContext } from "@pureportal/api";
import { customerRequestsContract } from "../../contract/customer-requests";
import type { CloudActor } from "../../lib/cloud-contract";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function customerRequestsRouter(runtime: CloudRuntime) {
  const api = implement(customerRequestsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const requests = runtime.customerRequests;
  const customer = async (actor: CloudActor, customerId: string) => {
    const found = (await requests.customers(actor)).find(
      (entry) => entry.id === customerId,
    );
    if (!found) throw new ApiError("not_found", "Customer is unavailable.");
    return found;
  };
  return implement(customerRequestsContract)
    .$context<ApiContext>()
    .router({
      listCustomers: api.listCustomers.handler(async ({ input, context }) =>
        pageOfList(await requests.customers(cloudActorOf(context)), input),
      ),
      getCustomer: api.getCustomer.handler(({ input, context }) =>
        customer(cloudActorOf(context), input.customerId),
      ),
      createCustomer: api.createCustomer.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await requests.createCustomer(actor, input);
        setLocation(context, `/api/v1/customers/${id}`);
        return customer(actor, id);
      }),
      deleteCustomer: api.deleteCustomer.handler(async ({ input, context }) => {
        await requests.removeCustomer(cloudActorOf(context), input.customerId);
      }),
      listRequests: api.listRequests.handler(async ({ input, context }) =>
        pageOfList(
          await requests.forIssue(cloudActorOf(context), input.issueId),
          input,
        ),
      ),
      linkRequest: api.linkRequest.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await requests.link(
          actor,
          input.requestId,
          input.customerId,
        );
        return requests.request(actor, id);
      }),
      getIntake: api.getIntake.handler(({ context }) =>
        requests.settings(cloudActorOf(context)),
      ),
      updateIntake: api.updateIntake.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await requests.updateSettings(actor, input.teamId);
        return requests.settings(actor);
      }),
      updateChannel: api.updateChannel.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await requests.setChannelEnabled(actor, input.channel, input.enabled);
        return requests.settings(actor);
      }),
      rotateChannelSecret: api.rotateChannelSecret.handler(
        ({ input, context }) =>
          requests.rotate(cloudActorOf(context), input.channel),
      ),
    });
}
