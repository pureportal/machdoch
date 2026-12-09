import { authChecks } from "@pureportal/conformance";
import { conformanceSuite } from "@pureportal/conformance/vitest";
import { afterAll } from "vitest";
import { createCloudRuntime, type CloudRuntime } from "./runtime";
import { createTestCloudDatabase } from "./test-database";

const origin = "https://cloud.example.test";
let runtime: CloudRuntime | null = null;

afterAll(async () => {
  await runtime?.database.close();
});

conformanceSuite(
  "machdoch.cloud sign-in",
  async () => {
    runtime = createCloudRuntime(await createTestCloudDatabase(), origin);
    const identity = runtime.identity;
    return {
      url: origin,
      slug: "machdoch-cloud",
      title: "machdoch.cloud",
      fetch: async (request) =>
        (await identity.handle(request, { ip: "198.51.100.7" })) ??
        new Response(null, { status: 404 }),
      signIn: () => Promise.reject(new Error("Not used by sign-in checks.")),
      personalAccessToken: () =>
        Promise.reject(new Error("Not used by sign-in checks.")),
    };
  },
  authChecks,
);
