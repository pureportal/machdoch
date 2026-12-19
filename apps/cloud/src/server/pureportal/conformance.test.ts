import { readFile } from "node:fs/promises";
import type { ToolSnapshot } from "@pureportal/catalog";
import { conformanceClientDocuments } from "@pureportal/conformance";
import { conformanceSuite } from "@pureportal/conformance/vitest";
import { afterAll, describe, vi } from "vitest";
import {
  closeCloudRuntime,
  getCloudRuntime,
  initializeCloudRuntime,
} from "../cloud/runtime";
import { createPersistentCloudRuntime } from "../cloud/startup";
import { closePurePortal } from "./handler";
import { cloudConformanceTarget } from "./test-conformance";

const PAGES = process.env.MACHDOCH_CLOUD_CONFORMANCE_PAGES;
const SNAPSHOT = new URL(
  "../../../../../openapi/machdoch-cloud.tools.json",
  import.meta.url,
);

const { CLIENT_DOCUMENT, MISMATCHED_DOCUMENT } = vi.hoisted(() => ({
  CLIENT_DOCUMENT: "https://conformance.pureportal.test/oauth/client.json",
  MISMATCHED_DOCUMENT:
    "https://conformance.pureportal.test/oauth/mismatched.json",
}));

vi.mock("@pureportal/oauth", async (original) => {
  const oauth = await original<typeof import("@pureportal/oauth")>();
  const documents = conformanceClientDocuments(
    CLIENT_DOCUMENT,
    MISMATCHED_DOCUMENT,
  );
  const guarded = oauth.guardedClientDocumentFetcher(false);
  return {
    ...oauth,
    createAuthorizationServer: (
      options: Parameters<typeof oauth.createAuthorizationServer>[0],
    ) =>
      oauth.createAuthorizationServer({
        ...options,
        fetchClientDocument: async (url) => {
          const document = documents[url];
          if (!document) return guarded(url);
          return {
            status: 200,
            headers: new Headers({
              "content-type": "application/json",
              "cache-control": "max-age=300",
            }),
            body: new TextEncoder().encode(JSON.stringify(document)),
          };
        },
      }),
  };
});

describe.runIf(PAGES)("conformance", () => {
  conformanceSuite("machdoch.cloud", async () => {
    const runtime = await initializeCloudRuntime(createPersistentCloudRuntime);
    return {
      ...(await cloudConformanceTarget(runtime, PAGES!)),
      clientMetadata: {
        valid: CLIENT_DOCUMENT,
        mismatched: MISMATCHED_DOCUMENT,
      },
      snapshot: JSON.parse(await readFile(SNAPSHOT, "utf8")) as ToolSnapshot,
    };
  });

  afterAll(async () => {
    await closePurePortal(await getCloudRuntime());
    await closeCloudRuntime();
  }, 30_000);
});
