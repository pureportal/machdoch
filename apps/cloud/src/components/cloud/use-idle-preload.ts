"use client";

import { useEffect } from "react";

const preloadDelayMs = 400;

export function useIdlePreload(load: () => Promise<unknown>): void {
  useEffect(() => {
    let cancelled = false;
    const start = () => {
      if (!cancelled) void load().catch(() => undefined);
    };
    const timer = setTimeout(
      () =>
        "requestIdleCallback" in window
          ? requestIdleCallback(start, { timeout: 4000 })
          : start(),
      preloadDelayMs,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [load]);
}
