"use client";

import {
  billingApp,
  offersFor,
  type ChannelOffer,
  type PaidPlan,
  type Plan,
} from "@pureportal/billing-catalog";
import {
  useBillingLinks,
  useCheckout,
  useOffers,
  usePlan,
  useRestore,
  type BillingSource,
} from "@pureportal/billing-react";
import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { api, call } from "@/api/client";
import { FormMessage } from "@/components/form-message";
import { LoadPanel } from "@/components/load-panel";
import { Button } from "@/components/ui/button";
import {
  planFeatures,
  planSlug,
  type PlanFeature,
} from "@/lib/cloud-plan-contract";
import { cn } from "@/lib/utils";

const planNames: Record<Plan, string> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  business: "Business",
};

const featureLabels: Record<PlanFeature, string> = {
  loops: "Automations",
  releases: "Releases",
  branding: "Branding",
};

const billingSource: BillingSource = {
  app: planSlug,
  channel: "web",
  plan: () => call(api.GET("/billing-plans/current")),
  offers: async () => offersFor(planSlug, "web"),
  async checkout(offerId) {
    const { intentId, url } = await call(
      api.POST("/checkouts", { body: { offerId } }),
    );
    return { kind: "browser", intentId, url };
  },
  async intentStatus(intentId) {
    const { status } = await call(
      api.GET("/checkouts/{intentId}", { params: { path: { intentId } } }),
    );
    return status;
  },
  async restore() {
    const { url } = await call(
      api.POST("/purchase-restorations", { body: {} }),
    );
    return { kind: "browser", url };
  },
  open(url) {
    window.open(url, "_blank", "noopener");
  },
};

function offerPrice({ price, kind, interval }: ChannelOffer): string {
  const amount = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: price.currency,
    trailingZeroDisplay: "stripIfInteger",
  }).format(price.amountMinor / 100);
  return kind === "one_time" ? amount : `${amount} / ${interval}`;
}

function planContents(plan: PaidPlan): string {
  const contents = billingApp(planSlug).plans[plan]!;
  const projects = contents.limits["projects.count"];
  return [
    projects === null ? "Unlimited projects" : `${projects} projects`,
    ...planFeatures
      .filter((feature) => contents.entitlements.includes(feature))
      .map((feature) => featureLabels[feature]),
  ].join(", ");
}

function ExternalButton({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild variant="outline">
      <a href={href} target="_blank" rel="noreferrer">
        {label}
        <ExternalLink />
      </a>
    </Button>
  );
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : "Try again.";
}

export function PlanSettings() {
  const router = useRouter();
  const plan = usePlan(billingSource);
  const offers = useOffers(billingSource);
  const links = useBillingLinks(planSlug, "web");
  const checkout = useCheckout(billingSource, {
    onCompleted: () => {
      plan.reload();
      router.refresh();
    },
  });
  const restore = useRestore(billingSource);
  const failure = checkout.error ?? restore.error ?? plan.error;
  const paid = plan.data !== null && plan.data.plan !== "free";
  const ready =
    plan.data !== null && (paid || offers.data !== null || !offers.loading);
  return (
    <div className="cloud-settings">
      <section className="cloud-settings-section" aria-labelledby="plan-name">
        <header>
          <h2 id="plan-name">
            {plan.data ? planNames[plan.data.plan] : "Plan"}
          </h2>
        </header>
        {!ready && (
          <LoadPanel
            label="Loading plan…"
            error={plan.error === null ? null : failureText(plan.error)}
            onRetry={plan.reload}
          />
        )}
        {ready && !paid && (
          <ul className="cloud-member-list">
            {offers.data?.map((offer) => (
              <li key={offer.offerId}>
                <div>
                  <strong>
                    {planNames[offer.plan]} {offerPrice(offer)}
                  </strong>
                  <span>{planContents(offer.plan)}</span>
                </div>
                <Button
                  aria-label={`Upgrade to ${planNames[offer.plan]}`}
                  disabled={
                    checkout.status === "starting" ||
                    checkout.status === "waiting"
                  }
                  onClick={() => void checkout.start(offer.offerId)}
                >
                  Upgrade
                </Button>
              </li>
            ))}
          </ul>
        )}
        {ready && (
          <div className="fleet-form-actions">
            {paid && links.plan && (
              <ExternalButton href={links.plan} label="Manage plan" />
            )}
            {paid && links.cancel && (
              <ExternalButton href={links.cancel} label="Cancel subscription" />
            )}
            <Button
              variant="outline"
              disabled={restore.status === "starting"}
              onClick={() => void restore.restore()}
            >
              Restore purchase
            </Button>
            <FormMessage>
              {failure !== null
                ? failureText(failure)
                : checkout.status === "refused" && "The purchase was refused."}
            </FormMessage>
          </div>
        )}
        <nav
          className={cn(
            "flex-wrap gap-4 text-[13px] text-muted-foreground",
            ready || plan.error !== null ? "flex" : "hidden",
          )}
          aria-label="Legal"
        >
          {[
            { label: "Terms", href: links.legal.terms },
            { label: "Privacy", href: links.legal.privacy },
            { label: "EULA", href: links.legal.eula },
          ].map(({ label, href }) => (
            <a
              key={label}
              className="hover:text-foreground"
              href={href}
              target="_blank"
              rel="noreferrer"
            >
              {label}
            </a>
          ))}
        </nav>
      </section>
    </div>
  );
}
