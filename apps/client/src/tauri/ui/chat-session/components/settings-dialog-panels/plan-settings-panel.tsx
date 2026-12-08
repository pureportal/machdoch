import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { canUseDeviceSettings } from "../../../device-settings-platform";
import {
  loadPlan,
  restorePurchase,
  upgradePlan,
  type PlanOffer,
  type PlanView,
} from "../../../plan/plan-runtime";
import { openExternalUrl } from "../../../runtime";
import { SettingPanel, SettingsCard } from "./shared";

type PlanAction = "upgrade" | "restore";

const planName = (plan: string): string =>
  plan.charAt(0).toUpperCase() + plan.slice(1);

const offerPrice = (offer: PlanOffer): string => {
  const amount = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: offer.price.currency,
  }).format(offer.price.amountMinor / 100);
  return offer.interval ? `${amount} / ${offer.interval}` : amount;
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const openLink = (url: string): void => {
  void openExternalUrl(url).catch((error: unknown) =>
    console.error("Failed to open link", error),
  );
};

export const PlanSettingsPanel = (): JSX.Element => {
  const [view, setView] = useState<PlanView | null>(null);
  const [action, setAction] = useState<PlanAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const desktop = canUseDeviceSettings();

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void loadPlan()
      .then((plan) => {
        if (!disposed) setView(plan);
      })
      .catch((loadError: unknown) => {
        if (!disposed) setError(errorMessage(loadError));
      });
    return () => {
      disposed = true;
    };
  }, [desktop]);

  const run = async (
    nextAction: PlanAction,
    operation: () => Promise<PlanView>,
  ): Promise<void> => {
    setAction(nextAction);
    setError(null);
    try {
      setView(await operation());
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setAction(null);
    }
  };

  if (!desktop) {
    return (
      <SettingsCard title="Plan">
        <p role="status" className="py-4 text-sm text-slate-400">
          Open the desktop app to manage your plan.
        </p>
      </SettingsCard>
    );
  }

  if (!view) {
    return (
      <SettingsCard title="Plan">
        <div className="py-5">
          {error ? (
            <p role="alert" className="text-sm text-rose-300">
              {error}
            </p>
          ) : (
            <LoaderCircle
              aria-label="Loading"
              className="size-4 animate-spin text-slate-400"
            />
          )}
        </div>
      </SettingsCard>
    );
  }

  const free = view.plan === "free";
  const cancelUrl = view.links.cancel;

  return (
    <SettingsCard title="Plan">
      <SettingPanel label="Plan">
        <p className="text-sm font-medium text-slate-100">
          {planName(view.plan)}
        </p>
      </SettingPanel>
      {free
        ? view.offers.map((offer) => (
            <SettingPanel
              key={offer.offerId}
              label={planName(offer.plan)}
              detail={offerPrice(offer)}
            >
              <Button
                type="button"
                disabled={action !== null}
                onClick={() =>
                  void run(
                    "upgrade",
                    async () => (await upgradePlan(offer.offerId)).plan,
                  )
                }
                className="bg-sky-600 text-white hover:bg-sky-700"
              >
                {action === "upgrade" ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : null}
                Upgrade
              </Button>
            </SettingPanel>
          ))
        : null}
      <div
        data-setting-panel
        className="flex flex-wrap items-center gap-2 border-b border-slate-800/70 py-3.5"
      >
        {free ? null : (
          <Button
            type="button"
            variant="outline"
            onClick={() => openLink(view.links.manage)}
          >
            Manage plan
          </Button>
        )}
        {!free && cancelUrl ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => openLink(cancelUrl)}
          >
            Cancel subscription
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={action !== null}
          onClick={() => void run("restore", restorePurchase)}
        >
          {action === "restore" ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : null}
          Restore purchase
        </Button>
      </div>
      {error ? (
        <p role="alert" className="py-3 text-sm text-rose-300">
          {error}
        </p>
      ) : null}
      <nav
        aria-label="Legal"
        className="flex flex-wrap gap-4 py-3 text-xs text-slate-400"
      >
        {(
          [
            ["Terms", view.links.terms],
            ["Privacy", view.links.privacy],
            ["EULA", view.links.eula],
          ] as const
        ).map(([label, url]) => (
          <button
            key={label}
            type="button"
            onClick={() => openLink(url)}
            className="underline-offset-2 hover:text-slate-200 hover:underline"
          >
            {label}
          </button>
        ))}
      </nav>
    </SettingsCard>
  );
};
