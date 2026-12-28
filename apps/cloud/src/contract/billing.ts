import { operation, timestamp } from "@pureportal/api";
import * as z from "zod";

const TAG = "Billing";
const AREA = "settings";
const access = {
  access: "session",
  mcp: "excluded",
  reason: "People manage plans and purchases in settings.",
} as const;

export const billingPlan = z.object({
  plan: z.enum(["free", "plus", "pro", "business"]),
  entitlements: z.array(z.string()),
  limits: z.record(z.string(), z.number().int().nullable()),
  validUntil: timestamp.nullable(),
});

export const billingCheckout = z.object({
  intentId: z.string(),
  url: z.url(),
  status: z.enum([
    "open",
    "checkout",
    "completed",
    "expired",
    "refused",
    "refunded",
  ]),
});

export type BillingPlan = z.infer<typeof billingPlan>;
export type BillingCheckout = z.infer<typeof billingCheckout>;

export const billingContract = {
  plan: operation({
    method: "GET",
    path: "/billing-plans/current",
    operationId: "get_billing_plan",
    summary: "Get the billing plan",
    description: "Reads this server's plan with its entitlements and limits.",
    tag: TAG,
    area: AREA,
    ...access,
  })
    .input(z.object({}))
    .output(billingPlan),
  createCheckout: operation({
    method: "POST",
    path: "/checkouts",
    operationId: "create_checkout",
    summary: "Start a checkout",
    description: "Starts a browser checkout for an offer.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    ...access,
  })
    .input(z.object({ offerId: z.string().min(1).max(100) }))
    .output(billingCheckout),
  checkout: operation({
    method: "GET",
    path: "/checkouts/{intentId}",
    operationId: "get_checkout",
    summary: "Get a checkout",
    description:
      "Reads the status of a checkout and updates the plan once it completed.",
    tag: TAG,
    area: AREA,
    ...access,
  })
    .input(z.object({ intentId: z.string().min(1).max(200) }))
    .output(billingCheckout),
  restorePurchases: operation({
    method: "POST",
    path: "/purchase-restorations",
    operationId: "restore_purchases",
    summary: "Restore purchases",
    description: "Returns a link that moves earlier purchases to this server.",
    tag: TAG,
    area: AREA,
    ...access,
  })
    .input(z.object({}))
    .output(z.object({ url: z.url() })),
};
