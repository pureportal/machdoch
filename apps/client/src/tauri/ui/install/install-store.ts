import { useCallback, useState, useSyncExternalStore } from "react";
import { hasMediaHost } from "@machdoch/media-studio/tauri/ui/media/media-platform.js";
import { errorText, installApi, type InstallOverview } from "./install-api";

export interface InstallSnapshot {
  overview: InstallOverview | null;
  error: string | null;
  bytesPerSecond: number | null;
}

const BUSY_INTERVAL_MS = 1000;
const IDLE_INTERVAL_MS = 5000;
const RATE_WINDOW_MS = 8000;
const RATE_MINIMUM_SPAN_MS = 1500;

let snapshot: InstallSnapshot = {
  overview: null,
  error: null,
  bytesPerSecond: null,
};
let samples: { time: number; bytes: number }[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const schedule = () => {
  clearTimeout(timer);
  if (listeners.size === 0) return;
  const busy = snapshot.overview?.busy ?? false;
  timer = setTimeout(
    () => void poll(),
    busy && !document.hidden ? BUSY_INTERVAL_MS : IDLE_INTERVAL_MS,
  );
};

const transferRate = (overview: InstallOverview): number | null => {
  const now = performance.now();
  const bytes = overview.components.reduce(
    (total, component) => total + component.received,
    0,
  );
  samples = samples.filter(
    (sample) => now - sample.time <= RATE_WINDOW_MS && sample.bytes <= bytes,
  );
  samples.push({ time: now, bytes });
  const first = samples[0]!;
  const span = now - first.time;
  if (!overview.busy || span < RATE_MINIMUM_SPAN_MS) return null;
  return ((bytes - first.bytes) * 1000) / span;
};

export const publishOverview = (overview: InstallOverview) => {
  snapshot = {
    overview,
    error: null,
    bytesPerSecond: transferRate(overview),
  };
  emit();
  schedule();
};

const poll = async () => {
  try {
    publishOverview(await installApi.overview());
  } catch (error) {
    snapshot = { ...snapshot, error: errorText(error) };
    emit();
    schedule();
  }
};

const subscribe = (listener: () => void) => {
  if (!hasMediaHost()) return () => {};
  listeners.add(listener);
  if (listeners.size === 1) void poll();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearTimeout(timer);
  };
};

const read = () => snapshot;

export const useInstallSnapshot = (): InstallSnapshot =>
  useSyncExternalStore(subscribe, read, read);

export type RunInstallCommand = (task: () => Promise<InstallOverview>) => void;

export function useInstallCommand(): {
  run: RunInstallCommand;
  pending: boolean;
  error: string | null;
} {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback<RunInstallCommand>((task) => {
    setPending(true);
    setError(null);
    task()
      .then(publishOverview)
      .catch((failure: unknown) => setError(errorText(failure)))
      .finally(() => setPending(false));
  }, []);
  return { run, pending, error };
}
