import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { billingContract } from "../../contract/billing";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";

export function billingRouter({ billing }: CloudRuntime) {
  const api = implement(billingContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  return implement(billingContract)
    .$context<ApiContext>()
    .router({
      plan: api.plan.handler(({ context }) =>
        billing.plan(cloudActorOf(context)),
      ),
      createCheckout: api.createCheckout.handler(async ({ input, context }) => {
        const checkout = await billing.checkout(
          cloudActorOf(context),
          input.offerId,
        );
        setLocation(
          context,
          `/api/v1/checkouts/${encodeURIComponent(checkout.intentId)}`,
        );
        return checkout;
      }),
      checkout: api.checkout.handler(({ input, context }) =>
        billing.checkoutStatus(cloudActorOf(context), input.intentId),
      ),
      restorePurchases: api.restorePurchases.handler(({ context }) =>
        billing.restore(cloudActorOf(context)),
      ),
    });
}
