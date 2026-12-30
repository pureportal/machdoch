import type { AgentLiveState } from "../types.js";

const RESET_GRACE_MS = 30_000;
const ACTIVITY_INTERVAL_MS = 60_000;
/** Stops a run that hits a new limit after every wait. */
export const MAX_USAGE_LIMIT_WAITS = 5;

/** When the plan limit that stopped this turn lifts, if the provider said. */
export const findUsageLimitReset = (
  live: AgentLiveState | undefined,
): number | undefined => {
  const resets = (live?.limits ?? []).flatMap((limit) =>
    limit.limited && limit.resetsAt && limit.resetsAt > Date.now()
      ? [limit.resetsAt]
      : [],
  );
  return resets.length > 0 ? Math.max(...resets) : undefined;
};

const isSameDay = (left: Date, right: Date): boolean =>
  left.toDateString() === right.toDateString();

export const formatResetTime = (resetsAt: number): string => {
  const reset = new Date(resetsAt);
  return isSameDay(reset, new Date())
    ? reset.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : reset.toLocaleString([], {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
};

export const describeUsageLimitWait = (resetsAt: number): string =>
  `Plan limit reached. Continuing at ${formatResetTime(resetsAt)}.`;

export const getUsageLimitWaitMs = (resetsAt: number): number =>
  Math.max(0, resetsAt - Date.now()) + RESET_GRACE_MS;

/** Waits until a plan limit has lifted. Returns false when stopped first. */
export const waitForUsageLimitReset = async (
  resetsAt: number,
  signal: AbortSignal | undefined,
  onActivity: (() => void) | undefined,
): Promise<boolean> => {
  const waitUntil = Date.now() + getUsageLimitWaitMs(resetsAt);
  while (!signal?.aborted && Date.now() < waitUntil) {
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(
        finish,
        Math.min(ACTIVITY_INTERVAL_MS, waitUntil - Date.now()),
      );
      signal?.addEventListener("abort", finish, { once: true });
    });
    onActivity?.();
  }
  return !signal?.aborted;
};
