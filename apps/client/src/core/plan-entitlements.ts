export const ENTITLEMENTS_ENV = "MACHDOCH_ENTITLEMENTS";
export const UPGRADE_REQUIRED = "Upgrade to use this feature.";

export type PaidEntitlement =
  | "scheduler"
  | "remote.cloud"
  | "media.studio"
  | "voice"
  | "agents.concurrent";

export const hasEntitlement = (
  entitlement: PaidEntitlement,
  environment: NodeJS.ProcessEnv = process.env,
): boolean =>
  (environment[ENTITLEMENTS_ENV] ?? "").split(",").includes(entitlement);

export const requireEntitlement = (
  entitlement: PaidEntitlement,
  environment: NodeJS.ProcessEnv = process.env,
): void => {
  if (!hasEntitlement(entitlement, environment)) {
    throw new Error(UPGRADE_REQUIRED);
  }
};
