import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const testUserConfigRoot = mkdtempSync(
  join(tmpdir(), "machdoch-vitest-user-config-"),
);

process.env.MACHDOCH_USER_CONFIG_DIR = testUserConfigRoot;
process.env.MACHDOCH_ENTITLEMENTS =
  "scheduler,remote.cloud,media.studio,voice,agents.concurrent";

afterAll(() => {
  rmSync(testUserConfigRoot, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

const browserWindow = (globalThis as { window?: { matchMedia?: unknown } })
  .window;

if (browserWindow && typeof browserWindow.matchMedia !== "function") {
  Object.defineProperty(browserWindow, "matchMedia", {
    configurable: true,
    writable: true,
    value: (media: string) =>
      Object.assign(new EventTarget(), {
        media,
        matches: false,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
      }),
  });
}
