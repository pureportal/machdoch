import { randomUUID } from "node:crypto";
import { defaultEstimateScale } from "../../lib/cloud-contract";
import { handleCloudApi } from "../cloud/api";
import { createCloudRuntime, type CloudRuntime } from "../cloud/runtime";
import {
  createTestCloudDatabase,
  createTestOwner,
  createTestSession,
} from "../cloud/test-database";

export const testOrigin = "https://cloud.example.test";

export interface ApiTestContext {
  database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
  runtime: CloudRuntime;
  actor: Awaited<ReturnType<typeof createTestOwner>>;
  teamId: string;
  send: (
    path: string,
    init?: {
      method?: string;
      body?: unknown;
      headers?: Record<string, string>;
    },
  ) => Promise<Response>;
}

export async function createApiTestContext(
  options: Parameters<typeof createCloudRuntime>[2] = {},
): Promise<ApiTestContext> {
  const database = await createTestCloudDatabase();
  const runtime = createCloudRuntime(database, testOrigin, options);
  const actor = await createTestOwner(database);
  const teamId = (
    await runtime.planning.createTeam(actor, randomUUID(), {
      name: "Team",
      key: "TM",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    })
  ).id;
  const { cookie } = await createTestSession(database, actor.userId);
  const headers = {
    cookie,
    origin: testOrigin,
    "content-type": "application/json",
  };
  return {
    database,
    runtime,
    actor,
    teamId,
    send: (path, init = {}) => {
      const method = init.method ?? "GET";
      return handleCloudApi(
        new Request(`${testOrigin}/api/v1/${path}`, {
          method,
          headers: {
            ...headers,
            ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}),
            ...init.headers,
          },
          ...(init.body === undefined
            ? {}
            : { body: JSON.stringify(init.body) }),
        }),
        "127.0.0.1",
        runtime,
      );
    },
  };
}
