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
import { Button } from "@/components/ui/button";
import {
  planFeatures,
  planSlug,
  type PlanFeature,
} from "@/lib/cloud-plan-contract";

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
  return (
    <div className="cloud-settings">
      <section className="cloud-settings-section" aria-labelledby="plan-name">
        <header>
          <h2 id="plan-name">
            {plan.data
              ? planNames[plan.data.plan]
              : plan.loading
                ? "Loading…"
                : "Plan"}
          </h2>
        </header>
        {plan.data?.plan === "free" && (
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
        {checkout.status === "refused" && (
          <p role="alert" className="cloud-error">
            The purchase was refused.
          </p>
        )}
        {failure !== null && (
          <p role="alert" className="cloud-error">
            {failure instanceof Error ? failure.message : "Try again."}
          </p>
        )}
        {plan.data && (
          <div className="flex flex-wrap gap-2">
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
          </div>
        )}
        <nav
          className="flex flex-wrap gap-4 text-[13px] text-muted-foreground"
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
