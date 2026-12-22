import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import type { ParityOptions } from "@pureportal/parity/playwright";

const ORIGIN = process.env.MACHDOCH_CLOUD_ORIGIN ?? "https://127.0.0.1:4443";

export default defineConfig<ParityOptions>({
  testDir: "e2e",
  testMatch: ["parity.spec.ts", "organization-connected-apps.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: ORIGIN,
    ignoreHTTPSErrors: true,
    parityDocument: fileURLToPath(
      new URL("../../openapi/machdoch-cloud.openapi.json", import.meta.url),
    ),
    parityOutput: fileURLToPath(new URL("parity-results", import.meta.url)),
  },
  webServer: {
    command: "node --import @oxc-node/core/register e2e/parity-server.ts",
    url: `${ORIGIN}/healthz`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 300_000,
    env: { MACHDOCH_CLOUD_ORIGIN: ORIGIN },
  },
});
