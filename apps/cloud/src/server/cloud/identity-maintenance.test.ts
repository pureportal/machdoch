import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createCloudRuntime, type CloudRuntime } from "./runtime";
import { createTestCloudDatabase } from "./test-database";

const DAY_MS = 24 * 60 * 60_000;
let runtime: CloudRuntime;

beforeAll(async () => {
  runtime = createCloudRuntime(
    await createTestCloudDatabase(),
    "https://cloud.example.test",
  );
});

afterAll(async () => {
  await runtime?.database.close();
});

it("deletes tool calls older than 30 days", async () => {
  for (const [tool, age] of [
    ["expired", 31 * DAY_MS],
    ["kept", 29 * DAY_MS],
  ] as const) {
    await runtime.identity.auditStore.record({
      at: new Date(Date.now() - age),
      userId: randomUUID(),
      tenantId: null,
      grantId: randomUUID(),
      clientId: null,
      tool,
      operation: null,
      write: false,
      outcome: "success",
      code: null,
      entityIds: [],
      requestId: randomUUID(),
      script: null,
      alerts: [],
    });
  }

  await runtime.identity.maintain();

  const { rows } = await runtime.database.pool.query<{ tool: string }>(
    "SELECT tool FROM tool_call_audit",
  );
  expect(rows.map((row) => row.tool)).toEqual(["kept"]);
});
