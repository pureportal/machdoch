import {
  HubClient,
  HubError,
  LicenceClient,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  PaymentsUnavailableError,
  REFRESH_INTERVAL_MS,
  type CheckoutIntent,
  type LicenceClientOptions,
} from "@pureportal/billing";
import type { BillingCheckout, BillingPlan } from "../../../contract/billing";
import type { CloudActor } from "../../../lib/cloud-contract";
import { planSlug } from "../../../lib/cloud-plan-contract";
import { settingsHref } from "../../../lib/settings-navigation";
import type { SettingsCipher } from "../../settings-crypto";
import { CloudError, requireMembership } from "../access";
import type { CloudDatabase } from "../database";
import { loggedError } from "../logged-error";
import { createLicenceStorage } from "./licence-storage";
import { readPlan, writePlan } from "./plan";

export type BillingHubOptions = Pick<LicenceClientOptions, "hub" | "keys">;

export function configuredBillingHub(): BillingHubOptions {
  const url = process.env.PUREPORTAL_ACCOUNT_URL?.trim();
  return url ? { hub: new HubClient({ url }) } : {};
}

function checkoutOf(intent: CheckoutIntent): BillingCheckout {
  return { intentId: intent.id, url: intent.url, status: intent.status };
}

async function hubCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof PaymentsUnavailableError)
      throw new CloudError(
        503,
        "payments_unavailable",
        PAYMENTS_UNAVAILABLE_MESSAGE,
      );
    if (error instanceof HubError)
      throw new CloudError(409, error.code, error.message);
    throw error;
  }
}

export class CloudBilling {
  private readonly licence: LicenceClient;
  private readonly returnUrl: string;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly database: CloudDatabase,
    cipher: SettingsCipher | null,
    origin: string,
    hub: BillingHubOptions,
  ) {
    this.returnUrl = `${origin}${settingsHref("plan")}`;
    this.licence = new LicenceClient({
      app: planSlug,
      holderType: "installation",
      name: new URL(origin).host,
      channel: "web",
      environment: "live",
      storage: createLicenceStorage(database, cipher),
      ...hub,
    });
  }

  start(): void {
    const refresh = () => {
      this.refresh().catch((error: unknown) =>
        console.error("Plan refresh failed:", loggedError(error)),
      );
    };
    refresh();
    this.timer = setInterval(refresh, REFRESH_INTERVAL_MS.server);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    try {
      if ((await this.licence.current()).holderId) await this.licence.refresh();
    } finally {
      const { snapshot } = await this.licence.current();
      await this.database.transaction((sql) => writePlan(sql, snapshot));
    }
  }

  async plan(actor: CloudActor): Promise<BillingPlan> {
    await this.requireAdministrator(actor);
    await this.refresh().catch((error: unknown) =>
      console.error("Plan refresh failed:", loggedError(error)),
    );
    const plan = await this.database.transaction(readPlan);
    return {
      plan: plan.plan,
      entitlements: [...plan.entitlements],
      limits: { ...plan.limits },
      validUntil: plan.validUntil?.toISOString() ?? null,
    };
  }

  async checkout(actor: CloudActor, offerId: string): Promise<BillingCheckout> {
    await this.requireAdministrator(actor);
    return checkoutOf(
      await hubCall(() => this.licence.checkout(offerId, this.returnUrl)),
    );
  }

  async checkoutStatus(
    actor: CloudActor,
    intentId: string,
  ): Promise<BillingCheckout> {
    await this.requireAdministrator(actor);
    const intent = await hubCall(() =>
      this.licence.withCredential(({ credential }) =>
        this.licence.hub.checkoutIntent(intentId, credential),
      ),
    );
    if (intent.status === "completed") await hubCall(() => this.refresh());
    return checkoutOf(intent);
  }

  async restore(actor: CloudActor): Promise<{ url: string }> {
    await this.requireAdministrator(actor);
    const { url } = await hubCall(() => this.licence.restore(this.returnUrl));
    return { url };
  }

  private requireAdministrator(actor: CloudActor): Promise<unknown> {
    return this.database.transaction((sql) =>
      requireMembership(sql, actor, "settings.manage"),
    );
  }
}
