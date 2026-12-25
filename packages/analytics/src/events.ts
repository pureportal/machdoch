import { track, trackPage } from "@pureportal/analytics";
import {
  operationFeature,
  viewFeature,
  type Feature,
} from "@machdoch/analytics/catalog";

const activeStatuses = new Set([
  "queued",
  "running",
  "needs-review",
  "waiting-for-review",
  "canceling",
  "active",
]);

const outcomes = new Map([
  ["completed", "Job completed"],
  ["succeeded", "Job completed"],
  ["failed", "Job failed"],
  ["canceled", "Job cancelled"],
  ["cancelled", "Job cancelled"],
  ["interrupted", "Job cancelled"],
]);

const jobStarts = new Map<string, number>();
let currentView: string | undefined;

export function trackView(view: string): void {
  const feature = viewFeature(view);
  if (!feature || view === currentView) return;
  currentView = view;
  trackPage(`/app/${feature.replaceAll(".", "/")}`);
}

export function trackFeature(feature: Feature): void {
  track("Feature used", { feature });
}

export async function trackOperation<T>(
  operation: string,
  action: () => Promise<T>,
): Promise<T> {
  const feature = operationFeature(operation);
  if (!feature) return action();
  const started = performance.now();
  try {
    const result = await action();
    track("Operation completed", {
      feature,
      operation,
      duration_ms: millisecondsSince(started),
    });
    return result;
  } catch (error) {
    track("Operation failed", {
      feature,
      operation,
      duration_ms: millisecondsSince(started),
    });
    throw error;
  }
}

export function observeJob(id: string, feature: Feature, status: string): void {
  const started = jobStarts.get(id);
  const outcome = outcomes.get(status);
  if (outcome) {
    if (started === undefined) return;
    jobStarts.delete(id);
    track(outcome, { feature, duration_ms: millisecondsSince(started) });
    return;
  }
  if (started !== undefined || !activeStatuses.has(status)) return;
  jobStarts.set(id, performance.now());
  track("Job started", { feature });
}

function millisecondsSince(started: number): number {
  return Math.round(performance.now() - started);
}
