import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { handleCloudApi } from "../cloud/api";
import {
  createApiTestContext,
  testOrigin,
  type ApiTestContext,
} from "../routers/test-api";
import type { BoardView, IssueCardView, RunProgressView } from "./view-tools";

const PROTOCOL = "2026-07-28";
const VIEW_MIME = "text/html;profile=mcp-app";
const UI = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [VIEW_MIME] } },
};
const LINKS = {
  show_issue: "ui://machdoch-cloud/issue-card",
  show_run: "ui://machdoch-cloud/run-progress",
  show_board: "ui://machdoch-cloud/board",
};

interface ToolResult<T> {
  content: { type: string; text: string }[];
  structuredContent: T;
  isError?: boolean;
}

let context: ApiTestContext;
let token: string;
let issue: { id: string; identifier: string };
let runId: string;

async function created<T>(path: string, body: unknown): Promise<T> {
  const response = await context.send(path, { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json()) as T;
}

async function mcp<T>(
  method: string,
  params: Record<string, unknown>,
  capabilities: object = UI,
): Promise<T> {
  const name = params.name ?? params.uri;
  const response = await handleCloudApi(
    new Request(`${testOrigin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        "mcp-method": method,
        ...(typeof name === "string" ? { "mcp-name": name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: randomUUID(),
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL,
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
    context.runtime,
  );
  const body = (await response.json()) as { result?: T; error?: unknown };
  if (!body.result) throw new Error(JSON.stringify(body.error));
  return body.result;
}

async function call<T>(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult<T>> {
  const result = await mcp<ToolResult<T>>("tools/call", {
    name,
    arguments: args,
  });
  expect(result.isError ? result.content[0]?.text : "").toBe("");
  return result;
}

beforeAll(async () => {
  context = await createApiTestContext();
  const { actor, runtime } = context;
  token = (
    await runtime.identity.oauth.createPersonalAccessToken({
      userId: actor.userId,
      tenantId: actor.organizationId,
      name: "View reader",
      scopes: ["mcp:read", "mcp:write", "mcp:execute"],
      expiresAt: new Date(Date.now() + 86_400_000),
    })
  ).token;
  const project = await runtime.projects.create(actor, randomUUID(), {
    name: "Search",
    teamId: context.teamId,
    description: "",
  });
  issue = await created("issues", {
    teamId: context.teamId,
    projectId: project.id,
    title: "Ship search",
    priority: "high",
    dueOn: "2026-12-31",
  });
  const profile = await created<{ id: string }>("execution-profiles", {
    name: "Sandbox",
    target: "client",
    agent: "codex-cli",
    repository: "https://github.com/example/project",
    maxDurationSeconds: 3600,
    maxTokens: 10_000,
    requiredChecks: [],
    projectId: project.id,
  });
  runId = (
    await created<{ id: string }>("runs", {
      profileId: profile.id,
      subject: { kind: "issue", id: issue.id, revision: 1 },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("links each view tool to its view for clients with MCP Apps", async () => {
  const { tools } = await mcp<{
    tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[];
  }>("tools/list", {});
  for (const [name, uri] of Object.entries(LINKS))
    expect(tools.find((tool) => tool.name === name)?._meta?.ui).toEqual({
      resourceUri: uri,
    });

  const plain = await mcp<{ tools: { name: string; _meta?: unknown }[] }>(
    "tools/list",
    {},
    {},
  );
  expect(plain.tools.find((tool) => tool.name === "show_issue")?._meta).toBe(
    undefined,
  );
  expect(
    (await mcp<{ resources: unknown[] }>("resources/list", {}, {})).resources,
  ).toEqual([]);
});

it("lists and reads every view as a self-contained MCP App", async () => {
  const { resources } = await mcp<{
    resources: { uri: string; mimeType: string }[];
  }>("resources/list", {});
  expect(resources.map((resource) => resource.uri).sort()).toEqual(
    Object.values(LINKS).sort(),
  );
  for (const resource of resources) {
    expect(resource.mimeType).toBe(VIEW_MIME);
    const { contents } = await mcp<{
      contents: {
        uri: string;
        mimeType: string;
        text: string;
        _meta: { ui: Record<string, unknown> };
      }[];
    }>("resources/read", { uri: resource.uri });
    expect(contents).toHaveLength(1);
    const [content] = contents;
    expect(content).toMatchObject({ uri: resource.uri, mimeType: VIEW_MIME });
    expect(content!._meta.ui).toEqual({ csp: {} });
    expect(content!.text.startsWith("<!doctype html>")).toBe(true);
    expect(content!.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
  }
});

it("shows an issue with a text summary and marks it done", async () => {
  const shown = await call<IssueCardView>("show_issue", {
    issueId: issue.identifier,
  });
  expect(shown.structuredContent).toMatchObject({
    id: issue.id,
    identifier: "TM-1",
    priority: "high",
    dueOn: "2026-12-31",
    latestRun: { id: runId, state: "queued" },
  });
  expect(shown.content[0]!.text).toBe(
    `TM-1 Ship search: ${shown.structuredContent.statusName}, high priority, due 2026-12-31, latest agent task queued. ${testOrigin}/open/issue/${issue.id}`,
  );

  await call("run_write_operation", {
    operation: "update_issue",
    input: { issueId: issue.id, statusCategory: "complete" },
  });
  const done = await call<IssueCardView>("show_issue", { issueId: issue.id });
  expect(done.structuredContent.state).toBe("complete");
});

it("shows an agent task's progress with a text summary and cancels it", async () => {
  const shown = await call<RunProgressView>("show_run", { runId });
  expect(shown.structuredContent).toMatchObject({
    id: runId,
    issueIdentifier: "TM-1",
    state: "queued",
    active: true,
    stage: 0,
    cancelRequested: false,
    webUrl: `${testOrigin}/open/task/${runId}`,
  });
  expect(shown.content[0]!.text).toMatch(
    /^Agent task for TM-1 is queued \(0 of 5 stages done\), started .+, deadline .+\. https:\/\//,
  );

  await call("run_write_operation", {
    operation: "cancel_run",
    input: { runId },
  });
  const canceled = await call<RunProgressView>("show_run", { runId });
  expect(canceled.structuredContent.active).toBe(false);
  expect(canceled.structuredContent.stage).toBe(null);
});

it("shows a board with a text summary and moves an issue between columns", async () => {
  const second = await created<{ id: string; identifier: string }>("issues", {
    teamId: context.teamId,
    title: "Fix sign-in",
  });
  const shown = await call<BoardView>("show_board", {
    teamId: context.teamId,
  });
  const board = shown.structuredContent;
  expect(board.teamName).toBe("Team");
  expect(board.columns.map((column) => column.category)).not.toContain(
    "canceled",
  );
  const from = board.columns.find((column) =>
    column.issues.some((entry) => entry.id === second.id),
  )!;
  const to = board.columns.find((column) => column.category === "active")!;
  expect(shown.content[0]!.text).toContain(
    `${from.name} (${from.issues.length}): `,
  );
  expect(shown.content[0]!.text).toContain(`${second.identifier} Fix sign-in`);

  await call("run_write_operation", {
    operation: "update_issue",
    input: {
      issueId: second.id,
      status: { id: to.statusId, revision: to.revision },
    },
  });
  const moved = await call<BoardView>("show_board", { teamId: context.teamId });
  expect(
    moved.structuredContent.columns
      .find((column) => column.statusId === to.statusId)!
      .issues.map((entry) => entry.id),
  ).toContain(second.id);
});
