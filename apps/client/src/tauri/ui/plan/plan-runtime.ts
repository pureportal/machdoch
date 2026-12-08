import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useSyncExternalStore } from "react";

export type PaidEntitlement =
  | "scheduler"
  | "remote.cloud"
  | "media.studio"
  | "voice"
  | "agents.concurrent";

export interface PlanSnapshot {
  plan: string;
  entitlements: string[];
}

export interface PlanOffer {
  offerId: string;
  plan: string;
  kind: "subscription" | "one_time";
  interval: "month" | "year" | null;
  price: { amountMinor: number; currency: string };
}

export interface PlanLinks {
  manage: string;
  cancel: string | null;
  terms: string;
  privacy: string;
  eula: string;
}

export interface PlanView extends PlanSnapshot {
  agentSessionLimit: number | null;
  validUntil: number | null;
  channel: string;
  offers: PlanOffer[];
  links: PlanLinks;
}

export type PurchaseStatus = "completed" | "pending" | "refused" | "cancelled";

export interface UpgradeResult {
  status: PurchaseStatus;
  plan: PlanView;
}

const PLAN_CHANGED_EVENT = "billing-plan-changed";

let currentSnapshot: PlanSnapshot | null = null;
let started = false;
const listeners = new Set<() => void>();

const publish = (snapshot: PlanSnapshot): void => {
  currentSnapshot = {
    plan: snapshot.plan,
    entitlements: snapshot.entitlements,
  };
  for (const listener of listeners) listener();
};

const start = (): void => {
  if (started || !isTauri()) return;
  started = true;
  void listen<PlanSnapshot>(PLAN_CHANGED_EVENT, (event) =>
    publish(event.payload),
  ).catch((error: unknown) =>
    console.error("Failed to follow plan changes", error),
  );
  void invoke<PlanSnapshot>("billing_snapshot")
    .then(publish)
    .catch((error: unknown) => console.error("Failed to read the plan", error));
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePlanSnapshot = (): PlanSnapshot | null => {
  useEffect(start, []);
  return useSyncExternalStore(subscribe, () => currentSnapshot);
};

export const useEntitlement = (
  entitlement: PaidEntitlement,
): boolean | null => {
  const snapshot = usePlanSnapshot();
  if (!isTauri()) return true;
  return snapshot ? snapshot.entitlements.includes(entitlement) : null;
};

export const loadPlan = async (): Promise<PlanView> => {
  const plan = await invoke<PlanView>("billing_plan");
  publish(plan);
  return plan;
};

export const upgradePlan = async (offerId: string): Promise<UpgradeResult> => {
  const result = await invoke<UpgradeResult>("billing_upgrade", { offerId });
  publish(result.plan);
  return result;
};

export const restorePurchase = async (): Promise<PlanView> => {
  const plan = await invoke<PlanView>("billing_restore");
  publish(plan);
  return plan;
};
