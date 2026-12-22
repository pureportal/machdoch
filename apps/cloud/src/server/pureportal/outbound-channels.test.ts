import { randomBytes, randomUUID } from "node:crypto";
import type { Scope } from "@pureportal/catalog";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { CloudActor } from "../../lib/cloud-contract";
import {
  channelInputSchema,
  productInputSchema,
} from "../../lib/cloud-release-contract";
import { defaultChannelRules } from "../../lib/release-posts";
import { SettingsCipher } from "../settings-crypto";
import { handleCloudApi } from "../cloud/api";
import { createCloudRuntime, type CloudRuntime } from "../cloud/runtime";
import {
  createTestCloudDatabase,
  createTestOwner,
} from "../cloud/test-database";

const origin = "https://cloud.example.test";
const protocol = "2026-07-28";
const OUTBOUND = [
  "comment_on_pull_request",
  "create_channel",
  "launch_release",
  "publish_release_post",
  "retry_release_post",
  "review_pull_request",
  "schedule_release_post",
  "update_channel",
];
let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let owner: CloudActor;

function runWriteOperation(
  token: string,
  operation: string,
  input: Record<string, unknown>,
  capabilities: Record<string, unknown> = {},
) {
  return handleCloudApi(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocol,
        "mcp-method": "tools/call",
        "mcp-name": "run_write_operation",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "run_write_operation",
          arguments: { operation, input },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocol,
            "io.modelcontextprotocol/clientInfo": {
              name: "machdoch-cloud-test",
              version: "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": capabilities,
          },
        },
      }),
    }),
    "127.0.0.1",
    runtime,
  );
}

async function confirmation(
  token: string,
  operation: string,
  input: Record<string, unknown>,
): Promise<string> {
  const response = await runWriteOperation(token, operation, input, {
    elicitation: { form: {} },
  });
  const text = await response.text();
  const reply = JSON.parse(
    text
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice(5) ?? text,
  ) as { result?: { resultType?: string; inputRequests?: unknown } };
  expect(reply.result?.resultType, operation).toBe("input_required");
  return JSON.stringify(reply.result?.inputRequests);
}

async function accessToken(scopes: Scope[]): Promise<string> {
  return (
    await runtime.identity.oauth.createPersonalAccessToken({
      userId: owner.userId,
      tenantId: owner.organizationId,
      name: "Agent",
      scopes,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
  ).token;
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, origin, {
    credentialsCipher: new SettingsCipher(randomBytes(32)),
  });
  owner = await createTestOwner(database);
}, 120_000);

afterAll(async () => {
  await database?.close();
});

it("steps up to mcp:execute before anything leaves the organization", async () => {
  const token = await accessToken(["mcp:read", "mcp:write"]);
  for (const operation of OUTBOUND) {
    const response = await runWriteOperation(token, operation, {});
    expect(response.status, operation).toBe(403);
    expect(response.headers.get("www-authenticate"), operation).toContain(
      'scope="mcp:read mcp:execute"',
    );
  }
});

it("names the destination in the confirmation", async () => {
  const token = await accessToken(["mcp:read", "mcp:write", "mcp:execute"]);
  expect(
    await confirmation(token, "create_channel", {
      productId: randomUUID(),
      channel: {
        kind: "webhook",
        name: "Changelog",
        url: "https://hooks.example.com/releases",
        format: "json",
        rules: {
          maxLength: 500,
          hashtags: false,
          emoji: "none",
          includeLink: true,
          media: "landscape",
        },
      },
    }),
  ).toContain("https://hooks.example.com/releases");
});

it("names the channels a release and its posts go to", async () => {
  const { id: productId } = await runtime.releases.products.create(
    owner,
    randomUUID(),
    productInputSchema.parse({
      name: "machdoch",
      key: "machdoch",
      brand: {
        primary: "#6356cf",
        accent: "#7bc8ef",
        background: "#141519",
        foreground: "#eeedf2",
      },
    }),
  );
  await runtime.releases.products.createChannel(
    owner,
    randomUUID(),
    productId,
    channelInputSchema.parse({
      kind: "webhook",
      name: "Changelog",
      url: "https://hooks.example.com/releases",
      format: "json",
      rules: defaultChannelRules("webhook"),
      requiresApproval: false,
    }),
  );
  const { id: releaseId } = await runtime.releases.releases.create(
    owner,
    randomUUID(),
    { productId, version: "1.0", name: "", since: null, targetDate: null },
  );
  const [post] = (await runtime.releases.releases.get(owner, releaseId)).posts;
  const token = await accessToken(["mcp:read", "mcp:write", "mcp:execute"]);
  expect(
    await confirmation(token, "publish_release_post", { postId: post!.id }),
  ).toContain("Channel: Changelog (webhook)");
  expect(await confirmation(token, "launch_release", { releaseId })).toContain(
    "Channels: Changelog (webhook)",
  );
});
