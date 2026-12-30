import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { RuntimeConfig } from "../runtime-contract.generated.ts";
import type {
  AgentLiveState,
  TaskExecutionProgress,
  TaskExecutionRole,
  TaskExecutionSection,
} from "../types.ts";
import { createInstructionResolutionFixture } from "../__test__/instruction-test-helpers.ts";
import { createInstructionDeliveryPlan } from "../instruction-system/index.ts";
import { createCliInstructionCapabilityFromProbe } from "../provider-enrollment/instruction-delivery-preflight.ts";
import { probeProviderCli } from "../provider-enrollment/capability-registry.ts";
import type { AgentControlEndpoint } from "@machdoch/fleet-protocol/task-thinking";
import { hasUnpairedUtf16Surrogate } from "@machdoch/fleet-protocol/unicode";
import type { ModelDrivenExecutionParams } from "./agent-runtime-types.ts";
import type { PreparedConversationPromptContext } from "./conversation-prompt-context.ts";
import type { AgentToolExecutionResult } from "./agent-tools-shared.ts";
import {
  assertWindowsCommandLineLength,
  maybeExecuteExternalAgentProviderTask,
} from "./external-agent-provider.ts";
import { createExternalAgentResultProtocolInstructions } from "./external-agent-result-protocol.ts";
import { maybeExecuteModelDrivenTask } from "../agent-runtime.ts";
import { runWithTaskModelUsageRecording } from "../model-usage.ts";
import { replaceDiscoveredModelCapabilities } from "@machdoch/model-runtime/model-capabilities";

interface MockChildProcess extends EventEmitter {
  pid: number;
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  stdinText: string;
  kill: ReturnType<typeof vi.fn>;
}

interface SpawnCall {
  executable: string;
  args: string[];
  options: Record<string, unknown>;
  child: MockChildProcess;
}

const spawnCalls: SpawnCall[] = [];
const writeCopilotAssistantMessage = (
  child: MockChildProcess,
  content: string,
): void => {
  child.stdout.write(
    `${JSON.stringify({ type: "assistant.message", data: { content } })}\n`,
  );
};
const writeCopilotResult = (child: MockChildProcess, exitCode = 0): void => {
  child.stdout.write(`${JSON.stringify({ type: "result", exitCode })}\n`);
};
const writeCopilotTaskComplete = (
  child: MockChildProcess,
  data: Record<string, unknown>,
): void => {
  child.stdout.write(
    `${JSON.stringify({ type: "session.task_complete", data })}\n`,
  );
};
const writeCodexMessage = (child: MockChildProcess, content: string): void => {
  child.stdout.write(
    `${JSON.stringify({
      type: "item.completed",
      item: { id: randomUUID(), type: "agent_message", text: content },
    })}\n`,
  );
};
const writeCodexResult = (child: MockChildProcess): void => {
  child.stdout.write(
    `${JSON.stringify({
      type: "turn.completed",
      usage: {
        input_tokens: 100,
        cached_input_tokens: 50,
        cache_write_input_tokens: 0,
        output_tokens: 20,
        reasoning_output_tokens: 5,
      },
    })}\n`,
  );
};
const writeStructuredAnswer = (call: SpawnCall, content: string): void => {
  if (call.args.includes("--json")) {
    writeCodexMessage(call.child, content);
    writeCodexResult(call.child);
    return;
  }

  if (call.args.includes("stream-json")) {
    call.child.stdout.write(
      `${JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        num_turns: 1,
        result: content,
        usage: { input_tokens: 100, output_tokens: 20 },
      })}\n`,
    );
    return;
  }

  writeCopilotAssistantMessage(call.child, content);
  writeCopilotResult(call.child);
};
/** Claude's answer to a run with `--json-schema`. */
const writeStructuredOutput = (call: SpawnCall, output: unknown): void => {
  call.child.stdout.write(
    `${JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      num_turns: 1,
      result: "",
      structured_output: output,
    })}\n`,
  );
};
const waitForCondition = async (callback: () => unknown): Promise<void> => {
  await vi.waitFor(callback, { timeout: 15_000 });
};

// Capability probes now use the asynchronous command runner. Keep their
// canned outputs separate from the long-lived delegated process fixtures.
vi.mock("./streaming-command.js", () => ({
  runStreamingCommand: async (executable: string, args: string[]) => {
    const result = spawnSync(executable, args, { encoding: "utf8" });
    if (result.error)
      throw Object.assign(result.error, {
        stdout: result.stdout,
        stderr: result.stderr,
      });
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.status,
    };
  },
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  // These fixtures cover the one-shot CLI paths, so the probe sees a Copilot
  // build without server mode.
  spawnSync: vi.fn((_executable: string, args: string[]) => ({
    status: args.includes("--headless") ? 2 : 0,
    stdout: args.includes("--help")
      ? [
          "--config",
          "--json",
          "--append-system-prompt-file",
          "--append-subagent-system-prompt-file",
          "--autocompact",
          "--json-schema",
          "--mcp-config",
          "--setting-sources",
          "--strict-mcp-config",
          "--agent",
          "--attachment",
          "--context",
          "--effort",
          "--reasoning-effort",
          "--no-auto-update",
          "--no-custom-instructions",
          "--output-format",
          "--verbose",
          "--session-id",
          "--system-prompt-snapshot",
          "--stream",
          "--additional-mcp-config",
          "--disable-builtin-mcps",
          "--disable-mcp-server",
        ].join("\n")
      : "fixture-cli 1.0.0",
    stderr: "",
  })),
  spawn: vi.fn(
    (executable: string, args: string[], options: Record<string, unknown>) => {
      const child = new EventEmitter() as MockChildProcess;

      child.pid = 10_000 + spawnCalls.length;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdinText = "";
      child.kill = vi.fn();
      child.stdin.on("data", (chunk: Buffer | string) => {
        child.stdinText += chunk.toString();
      });
      spawnCalls.push({
        executable,
        args,
        options,
        child,
      });

      return child;
    },
  ),
}));

const originalEnvironment = new Map<string, string | undefined>();
const ENV_KEYS = [
  "MACHDOCH_CODEX_CLI_PATH",
  "MACHDOCH_CLAUDE_CLI_PATH",
  "MACHDOCH_COPILOT_CLI_PATH",
  "MACHDOCH_USER_CONFIG_DIR",
  "CODEX_HOME",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
  "OPENAI_API_KEY",
  "GOOGLE_API_KEY",
  "PERPLEXITY_API_KEY",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_MODEL",
  "CLAUDE_CODE_EFFORT_LEVEL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_VERTEX",
  "CLOUD_ML_REGION",
  "VERTEX_REGION_CLAUDE_HAIKU_5_5",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "COPILOT_HOME",
  "COPILOT_MODEL",
  "COPILOT_GITHUB_TOKEN",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "MY_GH_TOKEN",
  "GH_TOKEN_BACKUP",
  "LC_UNTRUSTED_SECRET",
  "UNTRUSTED_PROXY",
] as const;
const workspacesToClean: string[] = [];

const isolateEnvironment = (): void => {
  for (const key of ENV_KEYS) {
    if (!originalEnvironment.has(key)) {
      originalEnvironment.set(key, process.env[key]);
    }

    delete process.env[key];
  }
};

const restoreEnvironment = (): void => {
  for (const [key, value] of originalEnvironment) {
    if (value === undefined) {
      delete process.env[key];
      continue;
    }

    process.env[key] = value;
  }

  originalEnvironment.clear();
};

const createWorkspace = async (): Promise<string> => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "machdoch-codex-cli-"));
  workspacesToClean.push(workspaceRoot);
  process.env.MACHDOCH_USER_CONFIG_DIR = join(workspaceRoot, ".user-config");
  process.env.CODEX_HOME = join(workspaceRoot, ".provider-state", "codex");
  process.env.CLAUDE_CONFIG_DIR = join(
    workspaceRoot,
    ".provider-state",
    "claude",
  );
  process.env.COPILOT_HOME = join(workspaceRoot, ".provider-state", "copilot");
  return workspaceRoot;
};

const createConfig = (
  workspaceRoot: string,
  overrides: Partial<
    Pick<
      RuntimeConfig,
      | "mode"
      | "provider"
      | "model"
      | "reasoning"
      | "contextWindow"
      | "agentLimits"
    >
  > = {},
): RuntimeConfig => ({
  workspaceRoot,
  mode: overrides.mode ?? "machdoch",
  provider: overrides.provider ?? "codex-cli",
  model: overrides.model ?? "gpt-5.5",
  reasoning: overrides.reasoning ?? "default",
  contextWindow: overrides.contextWindow ?? "default",
  offline: false,
  compatibility: {
    discoverGithubCustomizations: false,
  },
  ...(overrides.agentLimits ? { agentLimits: overrides.agentLimits } : {}),
  providerAvailability: [
    { provider: "openai", configured: false },
    { provider: "anthropic", configured: false },
    { provider: "google", configured: false },
    {
      provider: "codex-cli",
      configured: (overrides.provider ?? "codex-cli") === "codex-cli",
    },
    {
      provider: "claude-cli",
      configured: overrides.provider === "claude-cli",
    },
    {
      provider: "copilot-cli",
      configured: overrides.provider === "copilot-cli",
    },
  ],
  webSearch: {
    activeProvider: "none",
    providerAvailability: [
      { provider: "perplexity", configured: false },
      { provider: "tavily", configured: false },
      { provider: "serper", configured: false },
    ],
  },
  reviewModel: {
    mode: "base",
  },
  internalTaskModel: {
    provider: overrides.provider ?? "codex-cli",
    model: overrides.model ?? "gpt-5.5",
    reasoning: "default",
  },
});

const preparedConversationContext: PreparedConversationPromptContext = {
  wasQueued: false,
  workspace: {
    selection: "selected",
    root: "C:/workspace",
  },
  sections: [],
  memory: {
    sessionEnabled: true,
    sessionEntries: [],
    globalEnabled: false,
    globalEntries: [],
  },
  uiControlEnabled: false,
};

const contextSections: TaskExecutionSection[] = [
  {
    title: "Task context",
    lines: ["task: inspect README.md"],
  },
];

const createExternalInstructionPlan = (
  resolution: ReturnType<typeof createInstructionResolutionFixture>,
  version = "fixture-cli 1.0.0",
  additionalFeatures: string[] = [],
  subagentInstructionFile = true,
) =>
  createInstructionDeliveryPlan(resolution, {
    capability: createCliInstructionCapabilityFromProbe(resolution, {
      provider: resolution.providerId as
        | "codex-cli"
        | "claude-cli"
        | "copilot-cli",
      executable: process.execPath,
      available: true,
      version,
      features:
        resolution.providerId === "claude-cli"
          ? [
              ...additionalFeatures,
              "--append-system-prompt-file",
              ...(subagentInstructionFile
                ? ["--append-subagent-system-prompt-file"]
                : []),
              "--autocompact",
              "--effort",
              "--json-schema",
              "--mcp-config",
              "--output-format",
              "--setting-sources",
              "--strict-mcp-config",
              "--verbose",
              "--session-id",
              "--system-prompt-snapshot",
            ]
          : resolution.providerId === "copilot-cli"
            ? [
                "--agent",
                "--attachment",
                "--context",
                "--reasoning-effort",
                "--no-auto-update",
                "--no-custom-instructions",
                "--output-format",
                "--stream",
                "--additional-mcp-config",
                "--disable-builtin-mcps",
                "--disable-mcp-server",
              ]
            : ["--config", "--json"],
      warnings: [],
    }),
  });

const createParams = (
  workspaceRoot: string,
  overrides: Partial<
    Pick<
      RuntimeConfig,
      | "mode"
      | "provider"
      | "model"
      | "reasoning"
      | "contextWindow"
      | "agentLimits"
    >
  > & {
    executionRole?: TaskExecutionRole;
    instructionBody?: string;
    onActionOutput?: ModelDrivenExecutionParams["onActionOutput"];
    onStateChange?: ModelDrivenExecutionParams["onStateChange"];
    task?: string;
  } = {},
): ModelDrivenExecutionParams & {
  preparedConversationContext: PreparedConversationPromptContext;
} => {
  const config = createConfig(workspaceRoot, overrides);

  if (config.provider === "unconfigured") {
    throw new Error("The external-provider fixture requires a provider.");
  }

  const instructionResolution = createInstructionResolutionFixture({
    providerId: config.provider,
    surface: "cli",
    model: config.model,
    ...(overrides.instructionBody === undefined
      ? {}
      : { body: overrides.instructionBody }),
  });
  return {
    task: overrides.task ?? "inspect README.md",
    config,
    taskContext: {
      task: overrides.task ?? "inspect README.md",
      effectiveTask: overrides.task ?? "inspect README.md",
      taskContextText: "",
      workspacePaths: [],
      suggestedTools: [],
      executionRole: overrides.executionRole ?? "executor",
      applicableInstructions: [],
      instructionResolution,
    },
    contextSections,
    instructionDeliveryPlan: createExternalInstructionPlan(
      instructionResolution,
    ),
    ...(overrides.onActionOutput
      ? { onActionOutput: overrides.onActionOutput }
      : {}),
    ...(overrides.onStateChange
      ? { onStateChange: overrides.onStateChange }
      : {}),
    preparedConversationContext,
  };
};

const readRunScopedSystemInstructions = async (
  provider: "codex-cli" | "claude-cli" | "copilot-cli",
  call: SpawnCall,
): Promise<string> => {
  const childEnv = call.options.env as NodeJS.ProcessEnv;
  if (provider === "codex-cli") {
    const config = await readFile(
      join(childEnv.CODEX_HOME!, "config.toml"),
      "utf8",
    );
    const serialized = config
      .split("\n")
      .find((line) => line.startsWith("developer_instructions = "))
      ?.slice("developer_instructions = ".length);
    expect(serialized).toBeDefined();
    return JSON.parse(serialized!) as string;
  }
  if (provider === "claude-cli") {
    const instructionFlagIndex = call.args.indexOf(
      "--append-system-prompt-file",
    );
    return await readFile(call.args[instructionFlagIndex + 1]!, "utf8");
  }
  const agentId = call.args
    .find((argument) => argument.startsWith("--agent="))
    ?.slice("--agent=".length);
  expect(agentId).toBeDefined();
  return await readFile(
    join(childEnv.COPILOT_HOME!, "agents", `${agentId}.agent.md`),
    "utf8",
  );
};

const capabilityProbe = vi.mocked(spawnSync).getMockImplementation()!;

beforeEach(() => {
  isolateEnvironment();
  spawnCalls.splice(0);
  vi.mocked(spawn).mockClear();
  vi.mocked(spawnSync).mockReset().mockImplementation(capabilityProbe);
});

afterEach(async () => {
  replaceDiscoveredModelCapabilities("copilot-cli", []);
  replaceDiscoveredModelCapabilities("codex-cli", []);
  replaceDiscoveredModelCapabilities("claude-cli", []);
  vi.useRealTimers();
  restoreEnvironment();

  await Promise.all(
    workspacesToClean
      .splice(0)
      .map((workspaceRoot) =>
        rm(workspaceRoot, { recursive: true, force: true }),
      ),
  );
});

describe("maybeExecuteExternalAgentProviderTask", () => {
  it("runs native Codex goals through app-server until provider continuation finishes", async () => {
    const workspaceRoot = await createWorkspace();
    replaceDiscoveredModelCapabilities("codex-cli", [
      {
        id: "gpt-5.6-sol",
        capabilities: {
          contextWindowTokens: 272_000,
          longContextWindowTokens: 872_000,
        },
      },
    ]);
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot, {
      provider: "codex-cli",
      model: "gpt-5.6-sol",
      reasoning: "ultra",
      contextWindow: "highest",
    });
    params.nativeGoal = "All intake tests pass";
    params.captureGoalEvidence = true;
    const pending = runWithTaskModelUsageRecording(async () => {
      const result = await maybeExecuteExternalAgentProviderTask(params);
      if (!result) throw new Error("Native Codex execution was not selected.");
      return result;
    });
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    expect(call.args.slice(0, 3)).toEqual([
      "app-server",
      "--listen",
      "stdio://",
    ]);
    expect(call.args).toContain("features.goals=true");
    expect(call.args).toContain('model_reasoning_effort="ultra"');
    expect(call.args).toContain("model_context_window=872000");
    expect(call.args).not.toContain("--ephemeral");
    expect(call.args).not.toContain("--json");
    expect(await readRunScopedSystemInstructions("codex-cli", call)).toContain(
      "MACHDOCH-INSTRUCTION-ENVELOPE/1",
    );
    const emit = (event: Record<string, unknown>) =>
      call.child.stdout.write(`${JSON.stringify(event)}\n`);
    emit({ id: 1, result: {} });
    emit({ id: 2, result: { thread: { id: "thread-1" } } });
    emit({ id: 3, result: { goal: { status: "paused" } } });
    emit({ id: 4, result: { turn: { id: "turn-1" } } });
    emit({ id: 5, result: { goal: { status: "active" } } });
    emit({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        item: {
          id: "test-1",
          type: "commandExecution",
          aggregatedOutput: `${"x".repeat(2_100_000)}Every intake test passed.`,
          exitCode: 0,
        },
      },
    });
    emit({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: {
          items: Array.from({ length: 1_100 }, (_, index) => ({
            id: String(index),
            type: "reasoning",
            content: ["x".repeat(2_000)],
          })),
          id: "turn-1",
          status: "completed",
        },
      },
    });
    expect(call.child.stdin.writableEnded).toBe(false);
    emit({
      method: "turn/started",
      params: { threadId: "thread-1", turn: { id: "turn-2" } },
    });
    emit({
      method: "thread/goal/updated",
      params: { threadId: "thread-1", goal: { status: "complete" } },
    });
    emit({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        item: {
          id: "answer",
          type: "agentMessage",
          text: "Intake is verified.",
        },
      },
    });
    emit({
      method: "thread/tokenUsage/updated",
      params: {
        threadId: "thread-1",
        tokenUsage: {
          total: {
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
            cachedInputTokens: 10,
            reasoningOutputTokens: 5,
          },
        },
      },
    });
    emit({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-2", status: "completed" },
      },
    });
    expect(call.child.stdin.writableEnded).toBe(true);
    call.child.emit("close", 0, null);
    await expect(pending).resolves.toMatchObject({
      status: "executed",
      metadata: {
        goalToolEvidence: expect.stringContaining("Every intake test passed."),
        goalToolCallCount: 1,
        modelUsage: {
          totals: { modelCallCount: 2, totalTokens: 120 },
        },
      },
    });
  });
  it.each([
    ["codex-cli", "gpt-5.5", "MACHDOCH_CODEX_CLI_PATH"],
    ["claude-cli", "claude-opus-4-6", "MACHDOCH_CLAUDE_CLI_PATH"],
    ["copilot-cli", "gpt-5.4", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "delivers a selected answer language and removes it when unset through %s",
    async (provider, model, binaryEnvironmentKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryEnvironmentKey] = process.execPath;

      for (const answerLanguage of ["German", ""]) {
        const params = createParams(workspaceRoot, { provider, model });
        params.config.answerLanguage = answerLanguage;
        const previousCalls = spawnCalls.length;
        const pending = maybeExecuteExternalAgentProviderTask(params);
        await waitForCondition(() =>
          expect(spawnCalls).toHaveLength(previousCalls + 1),
        );
        const call = spawnCalls.at(-1)!;
        const instructions = await readRunScopedSystemInstructions(
          provider,
          call,
        );

        if (answerLanguage) {
          expect(instructions).toContain(
            'Write your final answer to the user in "German"',
          );
          expect(instructions).toContain("in the language the task requires");
        } else {
          expect(instructions).not.toContain(
            "Write your final answer to the user in",
          );
        }

        writeStructuredAnswer(call, "Done.");
        call.child.emit("close", 0, null);
        await expect(pending).resolves.toMatchObject({ status: "executed" });
      }
    },
  );

  it("launches native Claude goals without bare mode, preserves conversation context and takes steering", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    process.env.ANTHROPIC_API_KEY = "fixture-native-goal-key";
    const probe = vi.mocked(spawnSync).getMockImplementation()!;
    const help = probe(process.execPath, ["--help"]).stdout;
    vi.mocked(spawnSync).mockImplementation(
      (_executable, args = []) =>
        ({
          status: 0,
          stdout: args.includes("--help")
            ? `${String(help)}\n--bare\n--input-format`
            : "Claude Code 2.1.354",
          stderr: "",
        }) as ReturnType<typeof spawnSync>,
    );
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      model: "claude-opus-4-6",
      agentLimits: { executorTurns: 7, autopilotExecutorIterations: 3 },
    });
    params.nativeGoal = "All auth tests pass";
    params.captureGoalEvidence = true;
    params.conversationContext = {
      history: [],
      ...params.conversationContext,
      agentFeatures: { liveControl: true },
    };
    const progress: AgentLiveState[] = [];
    const controlEndpoints: (AgentControlEndpoint | null)[] = [];
    params.onStateChange = (event) => {
      if (event.agentLive) progress.push(event.agentLive);
      if (event.agentControl !== undefined)
        controlEndpoints.push(event.agentControl);
    };
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      "Claude Code 2.1.354",
      ["--bare", "--input-format"],
    );
    const pending = maybeExecuteExternalAgentProviderTask(params);
    await Promise.race([
      waitForCondition(() => expect(spawnCalls).toHaveLength(1)),
      pending.then((result) => {
        throw new Error(result?.reason ?? result?.summary);
      }),
    ]);
    const call = spawnCalls[0]!;
    const userMessages = () =>
      call.child.stdinText
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((message) => message.type === "user");
    await waitForCondition(() => expect(controlEndpoints).toHaveLength(1));
    expect(userMessages()).toMatchObject([
      { message: { content: "/goal All auth tests pass" } },
    ]);
    expect(call.child.stdin.writableEnded).toBe(false);
    const endpoint = controlEndpoints[0]!;
    expect(endpoint.capabilities).toEqual(["steer", "interrupt", "stop-task"]);
    const steered = await fetch(`${endpoint.url}/v1/steer`, {
      method: "POST",
      headers: { Authorization: `Bearer ${endpoint.token}` },
      body: JSON.stringify({ text: "Skip the docs." }),
    });
    expect(steered.status).toBe(200);
    expect(userMessages()[1]).toMatchObject({
      message: { content: "Skip the docs." },
      priority: "next",
    });
    call.child.stdout.write(
      `${JSON.stringify({ type: "user", isReplay: true, message: { role: "user", content: "Skip the docs." } })}\n`,
    );
    expect(call.args).not.toContain("--bare");
    // The whole goal loop runs in this invocation, so the task turn cap must not end it.
    expect(call.args).not.toContain("--max-turns");
    expect(await readRunScopedSystemInstructions("claude-cli", call)).toContain(
      params.task,
    );
    call.child.stdout.write(
      `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "test-1", content: "All auth tests passed." }] } })}\n`,
    );
    call.child.stdout.write(
      `${JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.13, status: "allowed" } } } })}\n`,
    );
    writeStructuredAnswer(call, "All auth tests pass.");
    call.child.emit("close", 0, null);
    await expect(pending).resolves.toMatchObject({
      status: "executed",
      metadata: {
        goalToolEvidence: expect.stringContaining("All auth tests passed."),
      },
    });
    expect(progress.at(-1)).toMatchObject({
      provider: "claude-cli",
      capabilities: [],
      limits: [{ id: "five_hour", usedPercent: 13 }],
      steering: [{ text: "Skip the docs.", status: "delivered" }],
    });
    expect(controlEndpoints.at(-1)).toBeNull();
    expect(call.child.stdin.writableEnded).toBe(true);
  });

  it.each([
    { scenario: "finish", jobsFinish: true },
    { scenario: "outlast the wait", jobsFinish: false },
  ])(
    "keeps a Claude goal turn running while background jobs $scenario",
    async ({ jobsFinish }) => {
      const workspaceRoot = await createWorkspace();
      const processKillSpy =
        process.platform === "win32"
          ? undefined
          : vi.spyOn(process, "kill").mockReturnValue(true);
      try {
        process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
        const params = createParams(workspaceRoot, { provider: "claude-cli" });
        params.captureGoalEvidence = true;
        const pending = maybeExecuteExternalAgentProviderTask(params);
        await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
        const call = spawnCalls[0]!;
        vi.useFakeTimers();
        const event = (value: Record<string, unknown>) =>
          call.child.stdout.write(`${JSON.stringify(value)}\n`);
        event({
          type: "system",
          subtype: "background_tasks_changed",
          tasks: [{ task_id: "cargo" }],
        });
        event({
          type: "result",
          subtype: "success",
          is_error: false,
          num_turns: 3,
          result: "Still in progress.",
        });
        await vi.advanceTimersByTimeAsync(5 * 60 * 1_000);
        expect(spawnCalls).toHaveLength(1);

        if (jobsFinish) {
          event({
            type: "system",
            subtype: "background_tasks_changed",
            tasks: [],
          });
          event({
            type: "assistant",
            message: {
              id: "follow-up",
              content: [{ type: "text", text: "Cargo passed." }],
            },
          });
          event({
            type: "result",
            subtype: "success",
            is_error: false,
            num_turns: 1,
            result: "Cargo passed.",
          });
          await vi.advanceTimersByTimeAsync(0);
          call.child.emit("close", 0, null);
          await expect(pending).resolves.toMatchObject({
            status: "executed",
            response: { markdown: "Cargo passed." },
          });
          return;
        }

        await vi.advanceTimersByTimeAsync(115 * 60 * 1_000);
        if (process.platform === "win32") {
          expect(spawnCalls[1]).toMatchObject({ executable: "taskkill" });
          spawnCalls[1]?.child.emit("close", 0, null);
        } else {
          expect(processKillSpy).toHaveBeenCalled();
          call.child.emit("close", null, "SIGTERM");
        }
        await expect(pending).resolves.toMatchObject({
          status: "blocked",
          summary: expect.stringContaining(
            "still waiting for background jobs after 2 hours",
          ),
          response: { markdown: "Still in progress." },
        });
      } finally {
        processKillSpy?.mockRestore();
      }
    },
  );

  it("rejects native goals on Claude versions without goal support", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      model: "claude-opus-4-6",
    });
    params.nativeGoal = "All auth tests pass";
    await expect(
      maybeExecuteExternalAgentProviderTask(params),
    ).resolves.toMatchObject({
      status: "blocked",
      reason: expect.stringContaining("2.1.354"),
    });
    expect(spawnCalls).toHaveLength(0);
  });
  it("continues a Ralph agent step when an enrolled MCP server is unreachable", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const server = createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected a TCP port.");
    const port = address.port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const configDirectory = join(workspaceRoot, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "blockbench",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: `http://127.0.0.1:${port}/bb-mcp`,
            },
          },
        ],
      }),
    );

    const resultPromise = maybeExecuteExternalAgentProviderTask({
      ...createParams(workspaceRoot),
      skipUnreachableMcpServers: true,
    });
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    const childEnv = call.options.env as NodeJS.ProcessEnv;
    const configuration = await readFile(
      join(childEnv.CODEX_HOME!, "config.toml"),
      "utf8",
    );
    expect(configuration).not.toContain("[mcp_servers.blockbench]");
    writeStructuredAnswer(call, "The Ralph step completed.");
    call.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "The Ralph step completed." },
    });
  });

  it("explains an MCP enrollment failure before starting the CLI", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const configDirectory = join(workspaceRoot, ".machdoch", "mcp");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      join(configDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "machdoch",
            enabled: true,
            transport: { type: "stdio", command: "node" },
          },
        ],
      }),
    );

    const result = await maybeExecuteExternalAgentProviderTask({
      ...createParams(workspaceRoot),
      skipUnreachableMcpServers: true,
    });

    expect(spawnCalls).toHaveLength(0);
    expect(result).toMatchObject({
      status: "blocked",
      summary: expect.stringContaining("server id `machdoch` is reserved"),
      reason: expect.stringContaining("server id `machdoch` is reserved"),
    });
  });

  it("reports a failed Codex turn instead of unrelated MCP stderr", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stderr.write("MCP server blockbench could not connect.\n");
    call.child.stdout.write(
      `${JSON.stringify({
        type: "turn.failed",
        error: { message: "The model is unavailable for this account." },
      })}\n`,
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "failed",
      summary: "Codex CLI failed: The model is unavailable for this account.",
      reason: "Codex CLI failed: The model is unavailable for this account.",
    });
  });

  it("lets Codex reconnect without starting completion shutdown or failing the result", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const processKillSpy = vi.spyOn(process, "kill").mockReturnValue(true);
    const progress: TaskExecutionProgress[] = [];
    const resultPromise = maybeExecuteExternalAgentProviderTask({
      ...createParams(workspaceRoot),
      onStateChange: (event) => {
        progress.push(event);
      },
    });
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    vi.useFakeTimers();
    call.child.stdout.write(
      `${JSON.stringify({
        type: "error",
        message:
          "Reconnecting... 4/5 (stream disconnected before completion: websocket closed by server before response.completed)",
      })}\n`,
    );
    await vi.advanceTimersByTimeAsync(20_000);
    expect(spawnCalls).toHaveLength(1);
    expect(processKillSpy).not.toHaveBeenCalled();
    writeStructuredAnswer(call, "Completed and verified the work.");
    call.child.emit("close", 0, null);
    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "Completed and verified the work." },
    });
    expect(
      progress.some((event) => event.timelineEvent?.phase === "failed"),
    ).toBe(false);
    expect(
      progress.some((event) => event.timelineEvent?.phase === "completed"),
    ).toBe(true);
  });

  it.each([0, 1])(
    "fails incomplete Codex streams despite answer text (exit %s)",
    async (exitCode) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      writeCodexMessage(call.child, "Partial answer.");
      call.child.stdout.write(
        `${JSON.stringify({ type: "error", message: "Connection lost." })}\n`,
      );
      call.child.emit("close", exitCode, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "failed",
        reason: "Codex CLI failed: Connection lost.",
      });
    },
  );

  it("keeps the last CLI diagnostic when no turn failure message was emitted", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stderr.write("WARNING: helper alias unavailable\n");
    call.child.stderr.write(
      "2026-09-25T22:42:51.321061Z ERROR rmcp::transport::worker: connection refused\n",
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "failed",
      reason:
        "Codex CLI exited with code 1. Last diagnostic: ERROR rmcp::transport::worker: connection refused",
    });
  });

  it("runs codex exec and returns stdout as the agent answer", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.executable).toBe(process.execPath);
    expect(call?.args.slice(0, 10)).toEqual([
      "exec",
      "--dangerously-bypass-approvals-and-sandbox",
      "--ephemeral",
      "--json",
      "--skip-git-repo-check",
      "--ignore-rules",
      "--cd",
      workspaceRoot,
      "--model",
      "gpt-5.5",
    ]);
    expect(call?.args).not.toContain("--ask-for-approval");
    expect(call?.args).not.toContain("--sandbox");
    expect(call?.args).toContain("--ephemeral");
    expect(call?.args).not.toContain("--ignore-user-config");
    expect(call?.args).toContain("skills.bundled.enabled=false");
    expect(call?.args).toContain("features.multi_agent=false");
    expect(call?.args).toContain("agents.enabled=false");
    expect(call?.args).toContain("--skip-git-repo-check");
    expect(call?.args).toContain("--ignore-rules");
    expect(call?.args).not.toContain("--dangerously-bypass-hook-trust");
    expect(call?.args.at(-1)).toBe("-");
    expect(call?.child.stdinText).toContain("User task:");
    expect(call?.options.cwd).toBe(workspaceRoot);

    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
    expect(result?.executedTools).toEqual(["shell"]);
    expect(result?.response?.markdown).toBe("Codex delegated answer.");
    expect(result?.metadata).toMatchObject({
      instructionEnrollmentCleanupStatus: "removed",
    });
    expect(spawnCalls).toHaveLength(1);
    expect(call?.child.stdout.destroyed).toBe(true);
    expect(call?.child.stderr.destroyed).toBe(true);
    expect(call?.child.listenerCount("exit")).toBe(0);
    expect(call?.child.listenerCount("close")).toBe(0);
    expect(call?.child.listenerCount("error")).toBe(0);
  });

  it.each([
    ["codex-cli", "MACHDOCH_CODEX_CLI_PATH", "gpt-5.5"],
    ["claude-cli", "MACHDOCH_CLAUDE_CLI_PATH", "claude-sonnet-4-6"],
    ["copilot-cli", "MACHDOCH_COPILOT_CLI_PATH", "auto"],
  ] as const)(
    "emits the full answer in completed model progress for %s",
    async (provider, binaryKey, model) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryKey] = process.execPath;
      const progress: TaskExecutionProgress[] = [];
      const answer = `${"x".repeat(3_999)}🦊${"y".repeat(16_000)}\nComplete answer.`;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider,
          model,
          onStateChange: (snapshot) => {
            progress.push(snapshot);
          },
        }),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      writeStructuredAnswer(call, answer);
      call.child.emit("close", 0, null);

      const result = await resultPromise;

      expect(result?.status).toBe("executed");
      expect(result?.response?.markdown).toBe(answer);
      expect(
        progress.find(
          (snapshot) => snapshot.timelineEvent?.phase === "completed",
        )?.assistantText,
      ).toBe(answer);
    },
  );

  it("reads original chat text, returns MCP memory updates, and closes the delegated endpoint", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    params.preparedConversationContext = {
      ...params.preparedConversationContext,
      memory: {
        ...params.preparedConversationContext.memory,
        sessionEntries: [],
        chatHistory: [
          {
            role: "assistant",
            content: "Original recommendations: 1. Read. 2. Search. 3. Retain.",
          },
        ],
      },
    };
    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    const instructions = await readRunScopedSystemInstructions(
      "codex-cli",
      call,
    );
    expect(instructions).toContain(
      "`search_chat_history` and `read_chat_history`",
    );
    const childEnv = call.options.env as NodeJS.ProcessEnv;
    const configuration = await readFile(
      join(childEnv.CODEX_HOME!, "config.toml"),
      "utf8",
    );
    const endpoint = JSON.parse(
      configuration.match(/MACHDOCH_LOCAL_MCP_URL = ("[^"]+")/u)![1]!,
    ) as string;
    const token = JSON.parse(
      configuration.match(/MACHDOCH_LOCAL_MCP_TOKEN = ("[^"]+")/u)![1]!,
    ) as string;
    const client = new Client({ name: "delegated-fixture", version: "1" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(endpoint), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }) as unknown as Transport,
      );
      const history = await client.callTool({
        name: "read_chat_history",
        arguments: { startIndex: 0 },
      });
      expect(history.content).toEqual([
        expect.objectContaining({
          type: "text",
          text: expect.stringContaining("3. Retain."),
        }),
      ]);
      const remembered = await client.callTool({
        name: "remember_session_memory",
        arguments: {
          fact: "Keep changes focused.",
          memory_key: "scope",
          kind: "constraint",
          search_terms: [],
          importance: 4,
          sensitivity: "non-sensitive",
        },
      });
      expect(remembered.isError).not.toBe(true);
    } finally {
      await client.close();
      writeStructuredAnswer(call, "Memory saved.");
      call.child.emit("close", 0, null);
    }
    const result = await resultPromise;
    expect(result?.memoryUpdates).toEqual([
      expect.objectContaining({
        scope: "session",
        entry: expect.objectContaining({ key: "scope" }),
      }),
    ]);
    expect(result?.executedTools).toEqual(["shell", "filesystem"]);
    await expect(fetch(endpoint)).rejects.toThrow();
  });

  it("publishes the completed answer without Stop when a tool stalls during shutdown", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new AbortController();
    const params = createParams(workspaceRoot);
    params.signal = controller.signal;
    let toolSignal: AbortSignal | undefined;
    let release: ((result: AgentToolExecutionResult) => void) | undefined;
    params.additionalToolDefinitions = [
      {
        spec: {
          name: "fixture_stalled_tool",
          description: "Wait",
          inputSchema: { type: "object", additionalProperties: false },
        },
        backingTool: "utilities",
        effect: "read",
        riskLevel: "low",
        execute: async (_args, context) => {
          toolSignal = context.signal;
          return new Promise<AgentToolExecutionResult>(
            (resolve) => (release = resolve),
          );
        },
      },
    ];
    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    const completed = vi.fn();
    const completion = resultPromise.then(completed);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    const childEnv = call.options.env as NodeJS.ProcessEnv;
    const configuration = await readFile(
      join(childEnv.CODEX_HOME!, "config.toml"),
      "utf8",
    );
    const endpoint = JSON.parse(
      configuration.match(/MACHDOCH_LOCAL_MCP_URL = ("[^"]+")/u)![1]!,
    ) as string;
    const token = JSON.parse(
      configuration.match(/MACHDOCH_LOCAL_MCP_TOKEN = ("[^"]+")/u)![1]!,
    ) as string;
    const client = new Client({ name: "shutdown-fixture", version: "1" });
    let toolCall: Promise<unknown> | undefined;
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(endpoint), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }) as unknown as Transport,
      );
      toolCall = client
        .callTool({ name: "fixture_stalled_tool", arguments: {} })
        .catch(() => undefined);
      await waitForCondition(() => expect(release).toBeDefined());
      writeStructuredAnswer(call, "The task is complete.");
      call.child.emit("close", 0, null);
      await vi.waitFor(() => expect(completed).toHaveBeenCalledOnce(), {
        timeout: 10_000,
      });
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "The task is complete." },
        executedTools: ["shell"],
      });
      expect(controller.signal.aborted).toBe(false);
      expect(toolSignal?.aborted).toBe(true);
      expect(diagnostic).toHaveBeenCalledWith(
        "Machdoch MCP shutdown timed out waiting for 1 tool call(s).",
      );
      await expect(fetch(endpoint)).rejects.toThrow();
    } finally {
      release?.({
        toolResult: {
          callId: "",
          name: "fixture_stalled_tool",
          output: "Late",
        },
        sections: [],
        traceLines: [],
      });
      call.child.emit("close", 0, null);
      await client.close();
      await toolCall;
      await completion;
    }
  });

  it("starts Codex after a transient run-scoped capability probe", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    vi.mocked(spawnSync)
      .mockReturnValueOnce({
        status: 0,
        stdout: "fixture-cli 1.0.0",
        stderr: "",
      } as never)
      .mockReturnValueOnce({
        status: 0,
        stdout: "Usage: codex",
        stderr: "",
      } as never)
      .mockReturnValueOnce({
        status: 0,
        stdout: "Usage: codex exec --json",
        stderr: "",
      } as never);

    await probeProviderCli("codex-cli", process.execPath, { force: true });

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    // Two probes of --version, --help, exec --help and features list.
    expect(vi.mocked(spawnSync)).toHaveBeenCalledTimes(8);
    writeStructuredAnswer(call, "Codex started after the probe recovered.");
    call.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "Codex started after the probe recovered." },
    });
  });

  it.each([
    ["codex-cli", "gpt-5.5", "MACHDOCH_CODEX_CLI_PATH"],
    ["claude-cli", "claude-opus-4-6", "MACHDOCH_CLAUDE_CLI_PATH"],
    ["copilot-cli", "gpt-5.4", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "preserves structured RALPH controls through %s",
    async (provider, model, binaryEnvironmentKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryEnvironmentKey] = process.execPath;
      const protocol = { kind: "ralph-iteration" } as const;
      const doneLine = createExternalAgentResultProtocolInstructions(protocol)
        .find((line) => line.startsWith("DONE: "))
        ?.slice("DONE: ".length);
      expect(doneLine).toBeDefined();
      const params = createParams(workspaceRoot, { provider, model });
      params.resultProtocol = protocol;

      const resultPromise = maybeExecuteExternalAgentProviderTask(params);

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      if (provider === "codex-cli") {
        expect(call.args).toContain("features.multi_agent=false");
        expect(call.args).toContain("agents.enabled=false");
      }
      if (provider === "claude-cli") {
        expect(call.args).toContain("--disallowedTools");
        expect(call.args).toContain("--json-schema");
      }
      if (provider === "copilot-cli")
        expect(call.args).toContain(
          "--excluded-tools=task,read_agent,write_agent,list_agents",
        );
      const systemInstructions = await readRunScopedSystemInstructions(
        provider,
        call,
      );
      expect(
        systemInstructions.includes("exactly one Machdoch control record"),
      ).toBe(provider !== "claude-cli");
      expect(systemInstructions).toContain(
        'Write your final answer to the user in "English"',
      );

      if (provider === "claude-cli") {
        writeStructuredOutput(call, {
          answer: "Completed delegated work.",
          control: { kind: "ralph-iteration", decision: "DONE" },
        });
      } else {
        writeStructuredAnswer(call, `Completed delegated work.\n${doneLine}`);
      }
      call.child.emit("close", 0, null);

      const result = await resultPromise;
      expect(result).toMatchObject({
        status: "executed",
        control: { kind: "ralph-iteration", decision: "DONE" },
        response: { markdown: "Completed delegated work." },
      });
      expect(result?.response?.markdown).not.toContain("MACHDOCH_CONTROL");
    },
  );

  it.each(["adapter", "runtime"] as const)(
    "delivers the parent instruction file to every native Claude subagent through the %s",
    async (entrypoint) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
      const params = createParams(workspaceRoot, {
        provider: "claude-cli",
        model: "claude-opus-4-6",
      });
      params.preparedConversationContext = {
        ...preparedConversationContext,
        parallelAgentMode: "native",
      };
      params.conversationContext = { history: [], parallelAgentMode: "native" };

      const resultPromise =
        entrypoint === "runtime"
          ? maybeExecuteModelDrivenTask(params)
          : maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      expect(call.args).not.toContain("--disallowedTools");
      const parentInstructionPath =
        call.args[call.args.indexOf("--append-system-prompt-file") + 1];
      expect(call.args).toContain("--append-subagent-system-prompt-file");
      expect(
        call.args[
          call.args.indexOf("--append-subagent-system-prompt-file") + 1
        ],
      ).toBe(parentInstructionPath);
      writeStructuredAnswer(call, "Completed native work.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it.each([
    ["codex-cli", "adapter", "MACHDOCH_CODEX_CLI_PATH"],
    ["copilot-cli", "adapter", "MACHDOCH_COPILOT_CLI_PATH"],
    ["codex-cli", "runtime", "MACHDOCH_CODEX_CLI_PATH"],
    ["copilot-cli", "runtime", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "blocks unverified native subagent instruction delivery for %s through the %s",
    async (provider, entrypoint, binaryEnvironmentKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryEnvironmentKey] = process.execPath;
      const params = createParams(workspaceRoot, { provider });
      params.preparedConversationContext = {
        ...preparedConversationContext,
        parallelAgentMode: "native",
      };
      params.conversationContext = { history: [], parallelAgentMode: "native" };

      const result =
        entrypoint === "runtime"
          ? await maybeExecuteModelDrivenTask(params)
          : await maybeExecuteExternalAgentProviderTask(params);

      expect(result?.status).toBe("blocked");
      expect(result?.summary).toContain("cannot confirm delivery");
      expect(spawnCalls).toHaveLength(0);
    },
  );

  it("blocks native Claude subagents without instruction file support", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const originalProbe = vi.mocked(spawnSync).getMockImplementation()!;
    vi.mocked(spawnSync).mockImplementation((...args) => {
      const result = originalProbe(...args);
      return {
        ...result,
        stdout: String(result.stdout).replace(
          "--append-subagent-system-prompt-file\n",
          "",
        ),
      };
    });
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      model: "claude-opus-4-6",
    });
    params.preparedConversationContext = {
      ...preparedConversationContext,
      parallelAgentMode: "native",
    };
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      "fixture-cli 1.0.0",
      [],
      false,
    );

    const result = await maybeExecuteExternalAgentProviderTask(params);

    expect(result?.status).toBe("blocked");
    expect(result?.summary).toContain("cannot confirm delivery");
    expect(spawnCalls).toHaveLength(0);
  });

  it("forwards a runtime-created instruction plan to CLI execution", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot, { provider: "codex-cli" });
    delete params.instructionDeliveryPlan;
    params.instructionDeliveryReceipts = [];

    const resultPromise = maybeExecuteModelDrivenTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    const nativeInstructions = await readRunScopedSystemInstructions(
      "codex-cli",
      call,
    );
    expect(nativeInstructions).toContain(
      params.taskContext.instructionResolution!.renderedEnvelope,
    );
    writeStructuredAnswer(call, "Completed direct runtime execution.");
    call.child.emit("close", 0, null);

    const result = await resultPromise;
    expect(result?.status).toBe("executed");
    expect(params.instructionDeliveryReceipts).toHaveLength(1);
    expect(result?.metadata?.instructionDeliveryPlanId).toBe(
      params.instructionDeliveryReceipts[0]?.planId,
    );
  });

  it("keeps native Codex agents disabled in Full Mode", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot, {
      provider: "codex-cli",
      model: "gpt-6-sol",
    });
    params.preparedConversationContext = {
      ...preparedConversationContext,
      parallelAgentMode: "machdoch",
    };

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    expect(call.args).toContain("features.multi_agent=false");
    expect(call.args).toContain("agents.enabled=false");
    expect(call.args).toContain("--ephemeral");

    writeStructuredAnswer(call, "Completed managed work.");
    call.child.emit("close", 0, null);
    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it.each([
    ["codex-cli", "gpt-6-sol", "MACHDOCH_CODEX_CLI_PATH"],
    ["claude-cli", "claude-opus-4-6", "MACHDOCH_CLAUDE_CLI_PATH"],
    ["copilot-cli", "gpt-5.4", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "restricts scoped workers on %s",
    async (provider, model, binaryEnvironmentKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryEnvironmentKey] = process.execPath;
      const params = createParams(workspaceRoot, { provider, model });
      params.scopedWorkerToolDefinitions = [];
      const resultPromise = maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      if (provider === "codex-cli") {
        expect(call.args).toContain("read-only");
        expect(call.args).not.toContain(
          "--dangerously-bypass-approvals-and-sandbox",
        );
        expect(call.args).toContain(
          'mcp_servers.machdoch.default_tools_approval_mode="approve"',
        );
      } else if (provider === "claude-cli") {
        expect(call.args).toContain("--tools");
        expect(call.args[call.args.indexOf("--tools") + 1]).toBe("");
      } else {
        expect(call.args).toContainEqual(
          expect.stringContaining(
            "--excluded-tools=task,read_agent,write_agent,list_agents,bash,powershell",
          ),
        );
      }
      writeStructuredAnswer(call, "Completed scoped work.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("fails closed when an external agent omits required RALPH control", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    params.resultProtocol = { kind: "ralph-validator" };

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    writeStructuredAnswer(call, "Completed without controller data.");
    call.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "failed",
      summary: expect.stringContaining("valid Machdoch control record"),
    });
  });

  it("cancels pending Codex recovery after a normal close", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeStructuredAnswer(call, "Codex delegated answer.");
      call.child.emit("exit", 0, null);
      call.child.emit("close", 0, null);

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Codex delegated answer." },
      });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(spawnCalls).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).not.toHaveBeenCalled();
      }
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it.each([
    { scenario: "the main process stays alive", exitBeforeRecovery: false },
    {
      scenario: "the main process exits but inherited stdio stays open",
      exitBeforeRecovery: true,
    },
  ])(
    "preserves a final Codex answer when $scenario",
    async ({ exitBeforeRecovery }) => {
      const workspaceRoot = await createWorkspace();
      const processKillSpy =
        process.platform === "win32"
          ? undefined
          : vi.spyOn(process, "kill").mockReturnValue(true);

      try {
        process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

        const resultPromise = maybeExecuteExternalAgentProviderTask(
          createParams(workspaceRoot),
        );

        await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
        const call = spawnCalls[0]!;

        vi.useFakeTimers();
        writeStructuredAnswer(call, "Codex completed answer.");
        if (exitBeforeRecovery) {
          call.child.emit("exit", 0, null);
        }
        await vi.advanceTimersByTimeAsync(10_000);

        if (process.platform === "win32") {
          expect(spawnCalls[1]).toMatchObject({
            executable: "taskkill",
            args: ["/PID", String(call.child.pid), "/T", "/F"],
          });
          spawnCalls[1]?.child.emit("close", 0, null);
        } else {
          expect(processKillSpy).toHaveBeenCalledWith(
            -Number(call.child.pid),
            "SIGTERM",
          );
          call.child.emit("close", null, "SIGTERM");
        }

        const result = await resultPromise;

        expect(result).toMatchObject({
          status: "executed",
          response: { markdown: "Codex completed answer." },
          metadata: {
            providerShutdownRecovered: true,
            providerShutdownRecoveryKind: exitBeforeRecovery
              ? "child-exit-close-timeout"
              : "final-output-exit-timeout",
            providerShutdownRecoveryGraceMs: 10_000,
            providerChildExitObservedBeforeRecovery: exitBeforeRecovery,
            providerChildExitCode: exitBeforeRecovery ? 0 : "unknown",
            providerChildExitSignal: "none",
          },
        });
        expect(
          result?.outputSections
            .find((section) => section.title === "Codex CLI")
            ?.lines.join("\n"),
        ).toContain(
          exitBeforeRecovery
            ? "provider shutdown: child exited but inherited stdio did not close within 10 seconds; descendant-tree termination requested and inherited streams closed"
            : "provider shutdown: final answer received; process-tree termination requested after the child did not exit within 10 seconds",
        );
        expect(
          result?.outputSections
            .find((section) => section.title === "Codex CLI")
            ?.lines.join("\n"),
        ).toContain(
          `provider child exit before recovery: ${exitBeforeRecovery ? "yes (code 0, signal none)" : "no"}`,
        );
        expect(
          result?.outputSections.find(
            (section) => section.title === "Codex CLI",
          )?.lines,
        ).toContain("exit code: 0");
        expect(
          spawnCalls.filter((spawnCall) => spawnCall.executable !== "taskkill"),
        ).toHaveLength(1);
        expect(call.child.stdout.destroyed).toBe(true);
        expect(call.child.stderr.destroyed).toBe(true);
        expect(call.child.listenerCount("exit")).toBe(0);
        expect(call.child.listenerCount("close")).toBe(0);
        expect(call.child.listenerCount("error")).toBe(0);
        const spawnCountAfterSettlement = spawnCalls.length;
        const killCountAfterSettlement = processKillSpy?.mock.calls.length;
        call.child.emit("close", 0, null);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(spawnCalls).toHaveLength(spawnCountAfterSettlement);
        if (processKillSpy) {
          expect(processKillSpy).toHaveBeenCalledTimes(
            killCountAfterSettlement ?? 0,
          );
        }
      } finally {
        processKillSpy?.mockRestore();
      }
    },
  );

  it("starts completion recovery only after a chunked Codex terminal event", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();

      const structuredOutput = [
        JSON.stringify({
          type: "item.completed",
          item: {
            id: "chunked-answer",
            type: "agent_message",
            text: "Codex completed in chunks.",
          },
        }),
        JSON.stringify({
          type: "turn.completed",
          usage: { input_tokens: 100, output_tokens: 20 },
        }),
        "",
      ].join("\n");
      const splitIndex = structuredOutput.indexOf(" in chunks");
      call.child.stdout.write(structuredOutput.slice(0, splitIndex));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(spawnCalls).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).not.toHaveBeenCalled();
      }

      call.child.stdout.write(structuredOutput.slice(splitIndex));
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]).toMatchObject({
          executable: "taskkill",
          args: ["/PID", String(call.child.pid), "/T", "/F"],
        });
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", null, "SIGTERM");
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Codex completed in chunks." },
        metadata: {
          providerShutdownRecoveryKind: "final-output-exit-timeout",
        },
      });
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("preserves a completed answer when cancellation races with active teardown recovery", async () => {
    const workspaceRoot = await createWorkspace();
    const controller = new AbortController();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask({
        ...createParams(workspaceRoot),
        signal: controller.signal,
      });

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeStructuredAnswer(call, "Codex completed answer.");
      await vi.advanceTimersByTimeAsync(10_000);
      controller.abort("late cancellation");

      if (process.platform === "win32") {
        expect(
          spawnCalls.filter((spawnCall) => spawnCall.executable === "taskkill"),
        ).toHaveLength(1);
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledTimes(1);
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", null, "SIGTERM");
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Codex completed answer." },
        metadata: { providerShutdownRecovered: true },
      });
      expect(
        spawnCalls.filter((spawnCall) => spawnCall.executable !== "taskkill"),
      ).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).toHaveBeenCalledTimes(2);
      }
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("does not latch partial cleanup noise as a Codex final answer", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();

      call.child.stdout.write(
        "SUCCESS: The process with PID 1234 (child process of PID 5678) has been terminated.\r\n",
      );
      await vi.advanceTimersByTimeAsync(10_000);

      expect(spawnCalls).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).not.toHaveBeenCalled();
      }

      writeStructuredAnswer(call, "Actual Codex answer.");
      call.child.emit("close", 0, null);
      const result = await resultPromise;
      expect(result).toMatchObject({
        status: "executed",
        response: { markdown: "Actual Codex answer." },
      });
      expect(result?.metadata).not.toHaveProperty("providerShutdownRecovered");
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("rejects a successful Codex exit without a terminal result event", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      call.child.stdout.write(" \r\n\t");
      call.child.emit("exit", 0, null);
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]?.executable).toBe("taskkill");
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", 0, null);
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "failed",
        metadata: {
          providerShutdownRecoveryKind: "child-exit-close-timeout",
          providerChildExitObservedBeforeRecovery: true,
          providerChildExitCode: 0,
        },
      });
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("preserves a known nonzero Codex exit instead of converting teardown recovery into success", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      call.child.stdout.write(
        "ERROR: Quota exceeded. Check your plan and billing details.",
      );
      call.child.emit("exit", 1, null);
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]?.executable).toBe("taskkill");
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", 1, null);
      }

      const result = await resultPromise;
      expect(result).toMatchObject({
        status: "failed",
        metadata: {
          providerShutdownRecovered: true,
          providerShutdownRecoveryKind: "child-exit-close-timeout",
          providerChildExitObservedBeforeRecovery: true,
          providerChildExitCode: 1,
        },
      });
      expect(result?.reason).toContain("quota exceeded");
      expect(result?.response).toBeUndefined();
      expect(
        spawnCalls.filter((spawnCall) => spawnCall.executable !== "taskkill"),
      ).toHaveLength(1);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("settles recovery when process-tree termination itself never closes", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeStructuredAnswer(call, "Codex completed answer.");
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.advanceTimersByTimeAsync(
        process.platform === "win32" ? 5_000 : 6_000,
      );

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Codex completed answer." },
      });
      if (process.platform === "win32") {
        expect(spawnCalls[1]?.child.kill).toHaveBeenCalledTimes(1);
        expect(call.child.kill).toHaveBeenCalledWith("SIGTERM");
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGKILL",
        );
      }
      expect(call.child.stdout.destroyed).toBe(true);
      expect(call.child.stderr.destroyed).toBe(true);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("preserves the completed result when process-tree signaling fails", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockImplementation(() => {
            throw new Error("simulated process-group kill failure");
          });

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      call.child.kill.mockImplementation(() => {
        throw new Error("simulated direct-child kill failure");
      });
      vi.useFakeTimers();
      writeStructuredAnswer(call, "Codex completed answer.");
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        spawnCalls[1]?.child.emit(
          "error",
          new Error("simulated taskkill failure"),
        );
      } else {
        await vi.advanceTimersByTimeAsync(6_000);
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Codex completed answer." },
        metadata: { providerShutdownRecovered: true },
      });
      expect(call.child.stdout.destroyed).toBe(true);
      expect(call.child.stderr.destroyed).toBe(true);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("recovers a non-exiting Claude CLI only after its terminal result event", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider: "claude-cli",
          model: "claude-sonnet-4-6",
        }),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeStructuredAnswer(call, "Delegated answer.");
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]).toMatchObject({
          executable: "taskkill",
          args: ["/PID", String(call.child.pid), "/T", "/F"],
        });
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", null, "SIGTERM");
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Delegated answer." },
        metadata: {
          providerShutdownRecoveryKind: "final-output-exit-timeout",
        },
      });
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("bounds captured and streamed delegated output", async () => {
    const workspaceRoot = await createWorkspace();
    const streamedChunks: string[] = [];

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        onActionOutput: (event) => {
          streamedChunks.push(event.chunk);
        },
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    writeStructuredAnswer(
      call!,
      `${"x".repeat(511_999)}\ud83e\udd8a${"x".repeat(100_000)}`,
    );
    call?.child.emit("close", 0, null);

    const result = await resultPromise;
    const markdown = result?.response?.markdown ?? "";

    expect(markdown.length).toBeLessThan(513_000);
    expect(markdown).toContain("[output truncated by machdoch]");
    expect(hasUnpairedUtf16Surrogate(markdown)).toBe(false);
    expect(
      result?.outputSections
        .find((section) => section.title === "Codex CLI answer")
        ?.lines.join("\n").length,
    ).toBeLessThan(13_000);
    expect(streamedChunks.length).toBeGreaterThan(0);
    expect(streamedChunks.every((chunk) => chunk.length <= 32_000)).toBe(true);
  });

  it.each([
    ["codex-cli", "MACHDOCH_CODEX_CLI_PATH"],
    ["claude-cli", "MACHDOCH_CLAUDE_CLI_PATH"],
    ["copilot-cli", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "delivers a command-line-sized request intact to %s over stdin",
    async (provider, binaryKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryKey] = process.execPath;
      const task = [
        `long-request-start-${provider}`,
        '"quotes", backslashes \\\\, shell & | < > ^ % !, CRLF\r\nand Unicode 🦊',
        "z".repeat(96_000),
        `long-request-end-${provider}`,
      ].join("\n");
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider,
          model:
            provider === "codex-cli"
              ? "gpt-5.5"
              : provider === "claude-cli"
                ? "claude-sonnet-4-6"
                : "auto",
          task,
        }),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      await waitForCondition(() => {
        expect(call.child.stdinText).toContain(`long-request-end-${provider}`);
      });

      expect(call.args.join(" ").length).toBeLessThan(8_191);
      expect(call.args.join("\n")).not.toContain(
        `long-request-start-${provider}`,
      );
      expect(call.child.stdinText).toContain(task);
      expect(
        call.child.stdinText.match(
          new RegExp(`long-request-start-${provider}`, "gu"),
        ),
      ).toHaveLength(1);
      expect(call.child.stdinText).not.toContain(
        "truncated after 64000 characters",
      );

      const childEnv = call.options.env as NodeJS.ProcessEnv;
      const invocationHome =
        provider === "codex-cli"
          ? childEnv.CODEX_HOME
          : provider === "claude-cli"
            ? childEnv.CLAUDE_CONFIG_DIR
            : childEnv.COPILOT_HOME;

      writeStructuredAnswer(call, "Delegated answer.");
      call.child.emit("close", 0, null);

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
      await expect(access(invocationHome ?? "")).rejects.toBeDefined();
    },
  );

  it("delivers prepared conversation context exactly once", async () => {
    const workspaceRoot = await createWorkspace();
    const marker = "conversation-context-exact-once";
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    params.preparedConversationContext = {
      ...preparedConversationContext,
      promptBlock: [
        "<conversation_context>",
        marker,
        "</conversation_context>",
      ].join("\n"),
      sections: [
        {
          title: "Recent conversation",
          lines: [marker],
        },
      ],
    };

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;

    expect(call.child.stdinText.match(new RegExp(marker, "gu"))).toHaveLength(
      1,
    );
    expect(call.child.stdinText).not.toContain("### Recent conversation");

    writeStructuredAnswer(call, "Codex delegated answer.");
    call.child.emit("close", 0, null);
    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("delivers the workspace release stage to the CLI agent", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    params.preparedConversationContext = {
      ...params.preparedConversationContext,
      releaseStage: "beta",
    };

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;

    expect(call.child.stdinText).toContain(
      "<workspace_release_stage>\nRelease stage: Beta.",
    );
    expect(call.child.stdinText.indexOf("Release stage: Beta.")).toBeLessThan(
      call.child.stdinText.indexOf("User task:"),
    );

    writeStructuredAnswer(call, "Delegated answer.");
    call.child.emit("close", 0, null);
    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it.each([true, false])(
    "delivers queued status %s to the CLI agent",
    async (wasQueued) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const params = createParams(workspaceRoot);
      params.preparedConversationContext = {
        ...params.preparedConversationContext,
        wasQueued,
      };

      const resultPromise = maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;

      expect(call.child.stdinText).toContain(
        `Queued before delivery: ${wasQueued ? "yes" : "no"}`,
      );
      expect(call.child.stdinText).toContain(params.task);
      const instructions = await readRunScopedSystemInstructions(
        "codex-cli",
        call,
      );
      expect(instructions).toContain("especially after a failure");
      expect(instructions).toContain("do not treat queueing alone");

      writeStructuredAnswer(call, "Delegated answer.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("tells the CLI agent when the message was queued and the user was last active", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    const now = Date.now();
    params.preparedConversationContext = {
      ...params.preparedConversationContext,
      wasQueued: true,
      queuedAt: now - 25 * 60_000,
      userLastActiveAt: now - 90 * 60_000,
    };
    params.conversationContext = {
      ...params.conversationContext,
      history: params.conversationContext?.history ?? [],
      agentFeatures: { liveControl: true },
    };

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;

    expect(call.child.stdinText).toContain(
      `Queued before delivery: yes (queued at ${new Date(now - 25 * 60_000).toISOString()}, 25 minutes before delivery)`,
    );
    expect(call.child.stdinText).toContain(
      `User last active on this PC: ${new Date(now - 90 * 60_000).toISOString()}, 90 minutes before delivery`,
    );
    const instructions = await readRunScopedSystemInstructions(
      "codex-cli",
      call,
    );
    expect(instructions).toContain("Ask the user only for a decision");
    expect(instructions).toContain("A question waits up to 10 minutes");
    expect(instructions).toContain("If they have been away for a while");
    expect(instructions).not.toContain("Do not ask the user for permission or clarification");

    writeStructuredAnswer(call, "Delegated answer.");
    call.child.emit("close", 0, null);
    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it.each([
    ["codex-cli", "MACHDOCH_CODEX_CLI_PATH", "--image"],
    ["copilot-cli", "MACHDOCH_COPILOT_CLI_PATH", "--attachment"],
  ] as const)(
    "passes many attachments through %s native repeated flags without instruction duplication",
    async (provider, binaryKey, attachmentFlag) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryKey] = process.execPath;
      const params = createParams(workspaceRoot, {
        provider,
        model: provider === "codex-cli" ? "gpt-5.5" : "auto",
        instructionBody: `attachment-instruction-${provider}`,
      });
      params.imageInputs = Array.from({ length: 64 }, (_, index) => ({
        path: join(workspaceRoot, `attachment-${index}.png`),
        mediaType: "image/png" as const,
        data: "",
      }));

      const resultPromise = maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;

      expect(
        call.args.filter((argument) => argument === attachmentFlag),
      ).toHaveLength(64);
      expect(() =>
        assertWindowsCommandLineLength(process.execPath, call.args, true),
      ).not.toThrow();
      expect(
        (await readRunScopedSystemInstructions(provider, call)).match(
          new RegExp(`attachment-instruction-${provider}`, "gu"),
        ),
      ).toHaveLength(1);

      writeStructuredAnswer(call, "Delegated answer.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("rejects a Windows command line above the portable wrapper bound", () => {
    expect(() =>
      assertWindowsCommandLineLength(
        "C:\\tools\\copilot.cmd",
        ["--attachment", `C:\\workspace\\${"x".repeat(8_000)}.png`],
        true,
      ),
    ).toThrow("portable 7500-character cmd.exe wrapper bound");
  });

  it("fails before launch when a Claude stdin request exceeds its documented limit", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;

    const result = await maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "claude-cli",
        model: "claude-sonnet-4-6",
        task: "x".repeat(10 * 1024 * 1024 + 1),
      }),
    );

    expect(spawnCalls).toHaveLength(0);
    expect(result).toMatchObject({
      status: "blocked",
      summary: expect.stringContaining(
        "Claude CLI accepts at most 10485760 bytes",
      ),
      reason: expect.stringContaining(
        "Claude CLI accepts at most 10485760 bytes",
      ),
    });
  });

  it("does not block delegated execution on conservative request-budget telemetry", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot);
    const resolution = {
      ...params.taskContext.instructionResolution!,
      budget: {
        ...params.taskContext.instructionResolution!.budget,
        providerLimitTokens: 16_400,
      },
    };
    params.taskContext.instructionResolution = resolution;
    params.instructionDeliveryPlan = createExternalInstructionPlan(resolution);
    const runId = `request-preflight-cleanup-${randomUUID()}`;
    params.runId = runId;

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    writeStructuredAnswer(call!, "Budget telemetry did not block execution.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
    const leakedMarkers = await Promise.all(
      (await readdir(tmpdir(), { withFileTypes: true }))
        .filter(
          (entry) =>
            entry.isDirectory() &&
            entry.name.startsWith("machdoch-instruction-run-"),
        )
        .map(async (entry) =>
          readFile(
            join(tmpdir(), entry.name, ".machdoch-instruction-session.json"),
            "utf8",
          ).catch(() => ""),
        ),
    );
    expect(leakedMarkers.some((marker) => marker.includes(runId))).toBe(false);
  });

  it("cleans run-scoped instructions when progress reporting fails before launch", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const runId = `progress-failure-cleanup-${randomUUID()}`;
    const params = createParams(workspaceRoot, {
      onStateChange: () => {
        throw new Error("Progress bridge unavailable.");
      },
    });
    params.runId = runId;

    await expect(maybeExecuteExternalAgentProviderTask(params)).rejects.toThrow(
      "Progress bridge unavailable.",
    );
    expect(spawnCalls).toHaveLength(0);

    const leakedMarkers = await Promise.all(
      (await readdir(tmpdir(), { withFileTypes: true }))
        .filter(
          (entry) =>
            entry.isDirectory() &&
            entry.name.startsWith("machdoch-instruction-run-"),
        )
        .map(async (entry) =>
          readFile(
            join(tmpdir(), entry.name, ".machdoch-instruction-session.json"),
            "utf8",
          ).catch(() => ""),
        ),
    );
    expect(leakedMarkers.some((marker) => marker.includes(runId))).toBe(false);
  });

  it("passes GPT-5.6 Ultra through to Codex CLI", async () => {
    const workspaceRoot = await createWorkspace();
    replaceDiscoveredModelCapabilities("codex-cli", [
      {
        id: "gpt-5.6-sol",
        capabilities: {
          contextWindowTokens: 272_000,
          longContextWindowTokens: 872_000,
        },
      },
    ]);

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "codex-cli",
        model: "gpt-5.6-sol",
        reasoning: "ultra",
        contextWindow: "highest",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--config");
    expect(call?.args).toContain('model_reasoning_effort="ultra"');
    expect(call?.args).toContain("model_context_window=872000");
    expect(
      call?.args.some((arg) => arg.startsWith("model_auto_compact_token_limit=")),
    ).toBe(false);

    writeStructuredAnswer(call!, "Codex Ultra answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "Codex Ultra answer." },
    });
  });

  it.each([
    ["lowest", "model_auto_compact_token_limit=200000"],
    ["default", "model_auto_compact_token_limit=400000"],
  ] as const)(
    "compacts a large-window Codex conversation early on the %s context size",
    async (contextWindow, autoCompactSetting) => {
      const workspaceRoot = await createWorkspace();
      replaceDiscoveredModelCapabilities("codex-cli", [
        {
          id: "gpt-6-astra",
          capabilities: {
            contextWindowTokens: 1_050_000,
            longContextWindowTokens: 1_050_000,
          },
        },
      ]);
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider: "codex-cli",
          model: "gpt-6-astra",
          contextWindow,
        }),
      );
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      expect(call.args).toContain(autoCompactSetting);
      expect(
        call.args.some((arg) => arg.startsWith("model_context_window=")),
      ).toBe(false);
      writeStructuredAnswer(call, "Codex answer.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("passes GPT-6 Astra Aeon through as persistent Codex reasoning", async () => {
    const workspaceRoot = await createWorkspace();
    replaceDiscoveredModelCapabilities("codex-cli", [
      {
        id: "gpt-6-astra",
        capabilities: {
          contextWindowTokens: 272_000,
          longContextWindowTokens: 872_000,
        },
      },
    ]);

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "codex-cli",
        model: "gpt-6-astra",
        reasoning: "aeon",
        contextWindow: "highest",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--model");
    expect(call?.args).toContain("gpt-6-astra");
    expect(call?.args).toContain('model_reasoning_effort="persistent"');
    expect(call?.args).not.toContain('model_reasoning_effort="aeon"');
    expect(call?.args).toContain("model_context_window=872000");

    writeStructuredAnswer(call!, "Codex Aeon answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "Codex Aeon answer." },
    });
  });

  it("ignores non-JSON process diagnostics around Codex result events", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    call?.child.stdout.write(
      "SUCCESS: The process with PID 1234 (child process of PID 5678) has been terminated.\r\n",
    );
    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.stdout.write(
      "SUCCESS: The process with PID 9012 has been terminated.\r\n",
    );
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
    expect(result?.summary).toBe("Codex delegated answer.");
    expect(result?.response?.markdown).toBe("Codex delegated answer.");
  });

  it("normalizes Windows extended-length workspace roots for Codex execution", async () => {
    const workspaceRoot = await createWorkspace();
    const configuredWorkspaceRoot =
      process.platform === "win32" ? `\\\\?\\${workspaceRoot}` : workspaceRoot;

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(configuredWorkspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const cdIndex = call?.args.indexOf("--cd") ?? -1;

    expect(call?.options.cwd).toBe(workspaceRoot);
    expect(cdIndex).toBeGreaterThanOrEqual(0);
    expect(call?.args[cdIndex + 1]).toBe(workspaceRoot);
    expect(await readRunScopedSystemInstructions("codex-cli", call!)).toContain(
      `Workspace: ${workspaceRoot}`,
    );

    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: {
        markdown: "Codex delegated answer.",
      },
    });
  });

  it("runs ask-mode generator tasks as constrained read-only Codex artifact jobs", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        mode: "ask",
        provider: "codex-cli",
        model: "gpt-5.5",
        reasoning: "low",
        executionRole: "generator",
        task: [
          "Create or update a Ralph flow graph.",
          "Output contract:",
          "- Return one complete Ralph flow JSON object in your final answer.",
          "- Wrap the JSON in <ralph_flow_json>...</ralph_flow_json> tags.",
        ].join("\n"),
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--sandbox");
    expect(call?.args).toContain("read-only");
    expect(call?.args).toContain("--ephemeral");
    expect(call?.args).not.toContain("--ignore-user-config");
    expect(call?.args).not.toContain(
      "--dangerously-bypass-approvals-and-sandbox",
    );
    expect(call?.args).not.toContain("--dangerously-bypass-hook-trust");
    expect(call?.args).toContain("--config");
    expect(call?.args).toContain('model_reasoning_effort="low"');
    expect(call?.args).toContain('model_verbosity="low"');
    const systemInstructions = await readRunScopedSystemInstructions(
      "codex-cli",
      call!,
    );
    expect(systemInstructions).toContain(
      "Run as a bounded artifact worker for Machdoch.",
    );
    expect(systemInstructions).toContain(
      "Use available tools when they materially reduce uncertainty; prefer short read-only workspace inspection.",
    );
    expect(systemInstructions).toContain(
      "Do not modify files, start or restart servers, install packages, run long-running commands, or perform broad workspace verification.",
    );
    expect(systemInstructions).toContain(
      "Return exactly the artifact or answer requested by the user task.",
    );
    expect(systemInstructions).not.toContain("Run with full local access");
    expect(systemInstructions).not.toContain("make requested changes");
    expect(systemInstructions).not.toContain(
      "Final response must summarize what changed",
    );
    expect(call?.child.stdinText).not.toContain(
      "Run as a bounded artifact worker for Machdoch.",
    );

    writeStructuredAnswer(call!, "<ralph_flow_json>{}</ralph_flow_json>");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("returns a failed result when codex exec exits nonzero", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    call?.child.stderr.write("authentication failed");
    call?.child.emit("close", 1, null);

    const result = await resultPromise;

    expect(result?.status).toBe("failed");
    expect(result?.reason).toContain("authentication failed");
  });

  it.each([
    '{"error":{"code":"refresh_token_reused","message":"Your refresh token has already been used to generate a new access token."}}',
    "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.",
    '{"error":{"code":"refresh_token_expired"}}',
    '{"error":{"code":"refresh_token_invalidated"}}',
    "Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again.",
    "Not logged in. Run codex login.",
  ])(
    "gives a sign-in recovery command for invalid Codex refresh tokens: %s",
    async (error) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      const processKillSpy =
        process.platform === "win32"
          ? undefined
          : vi.spyOn(process, "kill").mockReturnValue(true);
      call.child.stderr.write(error);
      call.child.emit("close", 1, null);
      if (process.platform === "win32")
        spawnCalls
          .find((entry) => entry.executable === "taskkill")
          ?.child.emit("close", 0, null);

      const result = await resultPromise;
      expect(result?.status).toBe("blocked");
      expect(result?.failure).toEqual({
        kind: "authentication",
        retryable: false,
      });
      expect(result?.reason).toContain(
        'codex -c cli_auth_credentials_store="file" login --device-auth',
      );
      expect(result?.reason).toContain("same OS user running Machdoch");
      expect(
        spawnCalls.filter((entry) => entry.executable !== "taskkill"),
      ).toHaveLength(1);
      processKillSpy?.mockRestore();
    },
  );

  it.each([
    ["win32", "stderr"],
    ["win32", "stdout"],
    ["win32", "stdout-error"],
    ["linux", "stderr"],
    ["linux", "stdout"],
    ["linux", "stdout-error"],
    ["linux", "stderr-after-limit"],
  ] as const)(
    "stops a persistent Codex authentication error on %s from %s without waiting for process exit",
    async (platform, stream) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const output = vi.fn();
      const originalPlatform = Object.getOwnPropertyDescriptor(
        process,
        "platform",
      )!;
      const processKillSpy = vi.spyOn(process, "kill").mockReturnValue(true);
      try {
        const resultPromise = maybeExecuteExternalAgentProviderTask({
          ...createParams(workspaceRoot),
          onActionOutput: output,
        });
        await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
        const child = spawnCalls[0]!.child;
        Object.defineProperty(process, "platform", { value: platform });
        vi.useFakeTimers();
        if (stream !== "stdout" && stream !== "stdout-error") {
          if (stream === "stderr-after-limit")
            child.stderr.write("x".repeat(140_000));
          child.stderr.write("refresh_token_");
          child.stderr.write("reused\n");
          child.stderr.write("refresh_token_reused\n".repeat(100));
        } else {
          child.stdout.write(
            `${JSON.stringify({ type: stream === "stdout-error" ? "error" : "turn.failed", error: { code: "refresh_token_reused", message: "Unauthorized" } })}\n`,
          );
        }
        if (process.platform === "win32")
          spawnCalls
            .find((entry) => entry.executable === "taskkill")
            ?.child.emit("close", 0, null);
        else await vi.advanceTimersByTimeAsync(6_000);

        await expect(resultPromise).resolves.toMatchObject({
          status: "blocked",
          failure: { kind: "authentication", retryable: false },
        });
        const displayed = output.mock.calls
          .map(([event]) => event.chunk)
          .join("");
        expect(displayed.match(/Codex sign-in is required/gu)).toHaveLength(1);
        expect(displayed).not.toContain("refresh_token_reused");
        expect(child.stdout.destroyed).toBe(true);
        expect(child.stderr.destroyed).toBe(true);
        if (platform === "linux") {
          expect(processKillSpy).toHaveBeenCalledWith(-child.pid, "SIGTERM");
          expect(processKillSpy).toHaveBeenCalledWith(-child.pid, "SIGKILL");
        }
        expect(
          spawnCalls.filter((entry) => entry.executable !== "taskkill"),
        ).toHaveLength(1);
      } finally {
        vi.useRealTimers();
        Object.defineProperty(process, "platform", originalPlatform);
        processKillSpy.mockRestore();
      }
    },
  );

  it("does not infer completion from human-readable Codex diagnostics", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;

      vi.useFakeTimers();
      call.child.stderr.write(
        'ERROR: unexpected status 503 Service Unavailable: {"error":"Too many concurrent requests"}\ntokens used\n174,659\n',
      );
      await vi.advanceTimersByTimeAsync(10_000);

      expect(spawnCalls).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).not.toHaveBeenCalled();
      }

      call.child.emit("close", 1, null);
      const result = await resultPromise;

      expect(result?.status).toBe("failed");
      expect(result?.metadata).not.toHaveProperty("providerShutdownRecovered");
      expect(result?.reason).toContain("Too many concurrent requests");
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("terminates and cleans up once when a spawned child errors before close", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      call.child.emit("error", new Error("simulated child process error"));

      if (process.platform === "win32") {
        expect(spawnCalls[1]?.executable).toBe("taskkill");
        call.child.emit("close", 1, null);
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGKILL",
        );
        call.child.emit("close", 1, null);
      }

      await expect(resultPromise).rejects.toThrow(
        "simulated child process error",
      );
      expect(call.child.stdout.destroyed).toBe(true);
      expect(call.child.stderr.destroyed).toBe(true);
      expect(call.child.listenerCount("exit")).toBe(0);
      expect(call.child.listenerCount("close")).toBe(0);
      expect(call.child.listenerCount("error")).toBe(0);
      expect(() => call.child.emit("close", 1, null)).not.toThrow();
      expect(
        spawnCalls.filter((spawnCall) => spawnCall.executable !== "taskkill"),
      ).toHaveLength(1);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("rejects promptly and starts process cleanup when codex exec is aborted", async () => {
    const workspaceRoot = await createWorkspace();
    const controller = new AbortController();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

      const resultPromise = maybeExecuteExternalAgentProviderTask({
        ...createParams(workspaceRoot),
        signal: controller.signal,
      });
      let resultSettled = false;
      void resultPromise
        .finally(() => {
          resultSettled = true;
        })
        .catch(() => undefined);

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0];

      writeCodexMessage(call!.child, "Codex completed-looking answer.");
      controller.abort(
        "Execution stopped after exceeding the safety timeout of 25ms.",
      );

      if (process.platform === "win32") {
        expect(spawnCalls[1]).toMatchObject({
          executable: "taskkill",
          args: ["/PID", String(call?.child.pid), "/T", "/F"],
        });
        call?.child.emit("close", null, "SIGTERM");
        await Promise.resolve();
        expect(resultSettled).toBe(false);
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(call?.options.detached).toBe(true);
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call?.child.pid),
          "SIGTERM",
        );
        call?.child.emit("close", null, "SIGTERM");
      }

      await expect(resultPromise).rejects.toThrow(
        "Execution stopped after exceeding the safety timeout of 25ms.",
      );
      if (processKillSpy) {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call?.child.pid),
          "SIGKILL",
        );
      }
      expect(
        spawnCalls.filter((spawnCall) => spawnCall.executable !== "taskkill"),
      ).toHaveLength(1);
      expect(call?.child.stdout.destroyed).toBe(true);
      expect(call?.child.stderr.destroyed).toBe(true);
      expect(call?.child.listenerCount("exit")).toBe(0);
      expect(call?.child.listenerCount("close")).toBe(0);
      expect(call?.child.listenerCount("error")).toBe(0);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("does not dispose run-scoped instructions before stdin failure cleanup finishes", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot),
      );
      let resultSettled = false;
      void resultPromise
        .finally(() => {
          resultSettled = true;
        })
        .catch(() => undefined);

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      call.child.stdin.emit("error", new Error("simulated stdin failure"));

      if (process.platform === "win32") {
        expect(spawnCalls[1]).toMatchObject({
          executable: "taskkill",
          args: ["/PID", String(call.child.pid), "/T", "/F"],
        });
        call.child.emit("close", null, "SIGTERM");
        await Promise.resolve();
        expect(resultSettled).toBe(false);
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGKILL",
        );
        call.child.emit("close", null, "SIGKILL");
      }

      await expect(resultPromise).rejects.toThrow("simulated stdin failure");
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("summarizes codex quota failures without echoing the delegated prompt", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    call?.child.stdout.write(
      [
        "OpenAI Codex v0.140.0-alpha.2",
        "user",
        "You are running as a delegated Codex CLI agent for Machdoch.",
        "ERROR: Quota exceeded. Check your plan and billing details.",
      ].join("\n"),
    );
    call?.child.emit("close", 1, null);

    const result = await resultPromise;

    expect(result?.status).toBe("failed");
    expect(result?.reason).toBe(
      "Codex CLI quota exceeded: Quota exceeded. Check your plan and billing details.",
    );
    expect(result?.reason).not.toContain("delegated Codex CLI agent");
  });

  it("summarizes structured codex api failures", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    call?.child.stderr.write(
      [
        "ERROR: {",
        '  "type": "error",',
        '  "error": {',
        '    "type": "invalid_request_error",',
        '    "message": "The following tools cannot be used with reasoning.effort minimal: image_gen, web_search.",',
        '    "param": "tools"',
        "  },",
        '  "status": 400',
        "}",
      ].join("\n"),
    );
    call?.child.emit("close", 1, null);

    const result = await resultPromise;

    expect(result?.status).toBe("failed");
    expect(result?.reason).toBe(
      "Codex CLI failed: The following tools cannot be used with reasoning.effort minimal: image_gen, web_search.",
    );
  });

  it("does not leak OpenAI API keys into Codex CLI authentication", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    await writeFile(
      join(workspaceRoot, ".env"),
      "OPENAI_API_KEY=sk-test-openai-key-1234567890\n",
      "utf8",
    );

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.OPENAI_API_KEY).toBeUndefined();
    expect(childEnv?.CODEX_API_KEY).toBeUndefined();

    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("passes explicit Codex auth through an isolated managed Codex home", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    process.env.CODEX_HOME = join(workspaceRoot, ".codex-home");
    process.env.CODEX_API_KEY = "codex-explicit-key";
    process.env.OPENAI_API_KEY = "openai-process-key";
    process.env.GOOGLE_API_KEY = "google-process-key";

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.CODEX_API_KEY).toBe("codex-explicit-key");
    expect(childEnv?.CODEX_HOME).toContain("machdoch-instruction-run-");
    expect(childEnv?.CODEX_HOME).not.toBe(join(workspaceRoot, ".codex-home"));
    expect(childEnv?.OPENAI_API_KEY).toBeUndefined();
    expect(childEnv?.GOOGLE_API_KEY).toBeUndefined();

    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
    await expect(access(childEnv?.CODEX_HOME ?? "")).rejects.toBeDefined();
  });

  it.each([0, 1])(
    "keeps refreshed Codex credentials for the next task after exit %s",
    async (exitCode) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
      const sourcePath = join(process.env.CODEX_HOME!, "auth.json");
      await mkdir(process.env.CODEX_HOME!, { recursive: true });
      await writeFile(sourcePath, '{"tokens":{"refresh_token":"original"}}');
      const params = createParams(workspaceRoot);
      const resultPromise = maybeExecuteExternalAgentProviderTask(params);

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      const childEnv = call.options.env as NodeJS.ProcessEnv;
      const refreshed = '{"tokens":{"refresh_token":"refreshed"}}';
      await writeFile(join(childEnv.CODEX_HOME!, "auth.json"), refreshed);
      expect(await readFile(sourcePath, "utf8")).toBe(refreshed);
      if (exitCode === 0) writeStructuredAnswer(call, "First task completed.");
      else call.child.stderr.write("fixture task failure");
      call.child.emit("close", exitCode, null);

      await expect(resultPromise).resolves.toMatchObject({
        status: exitCode === 0 ? "executed" : "failed",
      });
      await expect(access(childEnv.CODEX_HOME!)).rejects.toBeDefined();
      expect(await readFile(sourcePath, "utf8")).toBe(refreshed);

      const nextResultPromise = maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(2));
      const nextCall = spawnCalls[1]!;
      const nextEnv = nextCall.options.env as NodeJS.ProcessEnv;
      expect(
        await readFile(join(nextEnv.CODEX_HOME!, "auth.json"), "utf8"),
      ).toBe(refreshed);
      writeStructuredAnswer(nextCall, "Second task completed.");
      nextCall.child.emit("close", 0, null);
      await expect(nextResultPromise).resolves.toMatchObject({
        status: "executed",
      });
      expect(await readFile(sourcePath, "utf8")).toBe(refreshed);
    },
  );

  it("does not pass workspace environment values into delegated CLI processes", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    await writeFile(
      join(workspaceRoot, ".env"),
      [
        "CODEX_API_KEY=codex-workspace-key",
        "GOOGLE_API_KEY=google-workspace-key",
        "PERPLEXITY_API_KEY=perplexity-workspace-key",
      ].join("\n"),
      "utf8",
    );

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.CODEX_API_KEY).toBeUndefined();
    expect(childEnv?.GOOGLE_API_KEY).toBeUndefined();
    expect(childEnv?.PERPLEXITY_API_KEY).toBeUndefined();

    writeStructuredAnswer(call!, "Codex delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("runs claude in non-interactive print mode with the delegated prompt on stdin", async () => {
    const workspaceRoot = await createWorkspace();
    // The Claude CLI lists `<model>[1m]` for this account, so "highest" selects it.
    replaceDiscoveredModelCapabilities("claude-cli", [
      {
        id: "claude-sonnet-4-6",
        capabilities: { longContextWindowTokens: 1_000_000 },
      },
    ]);

    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "claude-cli",
        model: "claude-sonnet-4-6",
        reasoning: "high",
        contextWindow: "highest",
        agentLimits: {
          executorTurns: 7,
          autopilotExecutorIterations: 3,
        },
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.executable).toBe(process.execPath);
    expect(call?.args).toEqual(
      expect.arrayContaining([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        "claude-sonnet-4-6[1m]",
        "--dangerously-skip-permissions",
        "--no-session-persistence",
        "--append-system-prompt-file",
        "--mcp-config",
        "--strict-mcp-config",
        "--effort",
        "high",
        "--max-turns",
        "7",
      ]),
    );
    expect(call?.args).not.toContain("--autocompact");
    expect(call?.args).not.toContain(
      "Follow the Machdoch delegated task prompt supplied on stdin.",
    );
    expect(
      call?.args.filter((arg) => arg === "--strict-mcp-config"),
    ).toHaveLength(1);
    expect(call?.child.stdinText).not.toContain(
      "You are running as a delegated Claude CLI agent for Machdoch.",
    );
    expect(
      await readRunScopedSystemInstructions("claude-cli", call!),
    ).toContain(
      "You are running as a delegated Claude CLI agent for Machdoch.",
    );
    expect(call?.child.stdinText).toContain("User task:");

    writeStructuredAnswer(call!, "Claude delegated answer.");
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
    expect(result?.response?.markdown).toBe("Claude delegated answer.");
  });

  it.each([
    ["default", "400000"],
    ["lowest", "200000"],
  ] as const)(
    "compacts a Claude conversation early on the %s context size",
    async (contextWindow, autoCompactTokens) => {
      const workspaceRoot = await createWorkspace();
      process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider: "claude-cli",
          model: "opus",
          contextWindow,
        }),
      );
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      const flagIndex = call.args.indexOf("--autocompact");
      expect(call.args.slice(flagIndex, flagIndex + 2)).toEqual([
        "--autocompact",
        autoCompactTokens,
      ]);
      expect(call.args).toEqual(expect.arrayContaining(["--model", "opus"]));
      writeStructuredAnswer(call, "Claude delegated answer.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("ends a Claude run that used every allowed turn as unfinished, not failed", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "claude-cli",
        agentLimits: { executorTurns: 7, autopilotExecutorIterations: 3 },
      }),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stdout.write(
      `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "I'll build on it next." }] } })}\n`,
    );
    call.child.stdout.write(
      `${JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 8, errors: [] })}\n`,
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "blocked",
      summary:
        "Claude CLI hit its 7-turn limit and stopped before it finished. Continue the run, or raise Executor turns in Settings › Agent limits.",
      response: { markdown: "I'll build on it next." },
    });
  });

  it("continues a live Claude session at its turn limit before ending it unfinished", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    // The live session needs a Claude build that takes stream-json input.
    vi.mocked(spawnSync).mockImplementation((executable, args = []) => {
      const result = capabilityProbe(executable, [...args]);
      return args.includes("--help")
        ? { ...result, stdout: `${String(result.stdout)}\n--input-format` }
        : result;
    });
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      agentLimits: { executorTurns: 7, autopilotExecutorIterations: 1 },
    });
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      undefined,
      ["--input-format"],
    );
    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await Promise.race([
      waitForCondition(() => expect(spawnCalls).toHaveLength(1)),
      resultPromise.then((result) => {
        throw new Error(result?.reason ?? result?.summary);
      }),
    ]);
    const call = spawnCalls[0]!;
    expect(call.args).toEqual(
      expect.arrayContaining(["--input-format", "--max-turns", "7"]),
    );
    const maxTurns = `${JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 8, errors: [] })}\n`;

    call.child.stdout.write(maxTurns);
    await waitForCondition(() =>
      expect(call.child.stdinText).toContain("Continue the task"),
    );
    call.child.stdout.write(maxTurns);
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "blocked",
      summary:
        "Claude CLI hit its 7-turn limit again after 1 automatic continuation and stopped before it finished. Continue the run, or raise Executor turns or Machdoch continuations in Settings › Agent limits.",
    });
  });

  it("keeps a live Claude run going until its background jobs report", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    vi.mocked(spawnSync).mockImplementation((executable, args = []) => {
      const result = capabilityProbe(executable, [...args]);
      return args.includes("--help")
        ? { ...result, stdout: `${String(result.stdout)}\n--input-format` }
        : result;
    });
    const params = createParams(workspaceRoot, { provider: "claude-cli" });
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      undefined,
      ["--input-format"],
    );
    let settled = false;
    const resultPromise = maybeExecuteExternalAgentProviderTask(params).finally(
      () => {
        settled = true;
      },
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    const event = (value: Record<string, unknown>) =>
      call.child.stdout.write(`${JSON.stringify(value)}\n`);
    const result = (text: string) => ({
      type: "result",
      subtype: "success",
      is_error: false,
      num_turns: 1,
      result: text,
    });

    event({
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "tests" }],
    });
    event(result("Tests are still running."));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toBe(false);
    expect(call.child.stdin.writableEnded).toBe(false);

    event({ type: "system", subtype: "background_tasks_changed", tasks: [] });
    event({
      type: "assistant",
      message: { id: "next", content: [{ type: "text", text: "All passed." }] },
    });
    event(result("All passed."));
    await waitForCondition(() =>
      expect(call.child.stdin.writableEnded).toBe(true),
    );
    call.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "All passed." },
    });
  });

  it("keeps a live Claude answer when a later background notice changes nothing", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    vi.mocked(spawnSync).mockImplementation((executable, args = []) => {
      const result = capabilityProbe(executable, [...args]);
      return args.includes("--help")
        ? { ...result, stdout: `${String(result.stdout)}\n--input-format` }
        : result;
    });
    const params = createParams(workspaceRoot, { provider: "claude-cli" });
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      undefined,
      ["--input-format"],
    );
    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    expect(await readRunScopedSystemInstructions("claude-cli", call)).toContain(
      "reply with only <machdoch-answer-unchanged/>",
    );
    const event = (value: Record<string, unknown>) =>
      call.child.stdout.write(`${JSON.stringify(value)}\n`);
    const answer = (id: string, text: string) => {
      event({
        type: "assistant",
        message: { id, content: [{ type: "text", text }] },
      });
      event({
        type: "result",
        subtype: "success",
        is_error: false,
        num_turns: 1,
        result: text,
      });
    };

    event({
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "monitor" }],
    });
    answer("summary", "Season packs work end to end.");
    event({ type: "system", subtype: "background_tasks_changed", tasks: [] });
    answer("unchanged", "<machdoch-answer-unchanged/>");
    await waitForCondition(() =>
      expect(call.child.stdin.writableEnded).toBe(true),
    );
    call.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "executed",
      response: { markdown: "Season packs work end to end." },
    });
  });

  it("sends attached images to a live Claude session as image blocks", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    vi.mocked(spawnSync).mockImplementation((executable, args = []) => {
      const result = capabilityProbe(executable, [...args]);
      return args.includes("--help")
        ? { ...result, stdout: `${String(result.stdout)}\n--input-format` }
        : result;
    });
    const params = createParams(workspaceRoot, { provider: "claude-cli" });
    params.instructionDeliveryPlan = createExternalInstructionPlan(
      params.taskContext.instructionResolution!,
      undefined,
      ["--input-format"],
    );
    params.imageInputs = [
      { path: "C:/shots/screen.png", mediaType: "image/png", data: "aW1hZ2U=" },
    ];
    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await Promise.race([
      waitForCondition(() => expect(spawnCalls).toHaveLength(1)),
      resultPromise.then((result) => {
        throw new Error(result?.reason ?? result?.summary);
      }),
    ]);
    const call = spawnCalls[0]!;
    await waitForCondition(() =>
      expect(call.child.stdinText).toContain('"type":"image"'),
    );
    const userMessage = call.child.stdinText
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((message) => message.type === "user") as {
      message: { content: Record<string, unknown>[] };
    };
    expect(userMessage.message.content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "aW1hZ2U=" },
    });
    expect(userMessage.message.content.at(-1)?.type).toBe("text");

    writeStructuredAnswer(call, "Done.");
    call.child.emit("close", 0, null);
    await resultPromise;
  });

  it("labels the agent's last message when a CLI fails without diagnostics", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, { provider: "claude-cli" }),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stdout.write(
      `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Checking the build next." }] } })}\n`,
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "failed",
      reason:
        "Claude CLI exited with code 1 before finishing. Last message: Checking the build next.",
    });
  });

  it("blocks with sign-in recovery when the Claude login cannot be refreshed", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, { provider: "claude-cli" }),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stdout.write(
      `${JSON.stringify({ type: "assistant", error: "authentication_failed", message: { content: [{ type: "text", text: "Failed to authenticate: OAuth session expired and could not be refreshed" }] } })}\n`,
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "blocked",
      failure: { kind: "authentication", retryable: false },
      reason: expect.stringContaining("claude auth login"),
    });
  });

  it("keeps agent prose about login errors from blocking the run", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, { provider: "claude-cli" }),
    );
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    call.child.stdout.write(
      `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Failed to authenticate: OAuth session expired and could not be refreshed" }] } })}\n`,
    );
    call.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "failed" });
  });

  it.each([
    ["codex-cli", "MACHDOCH_CODEX_CLI_PATH"],
    ["claude-cli", "MACHDOCH_CLAUDE_CLI_PATH"],
    ["copilot-cli", "MACHDOCH_COPILOT_CLI_PATH"],
  ] as const)(
    "delivers the canonical Machdoch instructions exactly once for %s",
    async (provider, binaryKey) => {
      const workspaceRoot = await createWorkspace();
      process.env[binaryKey] = process.execPath;
      const canary = `exact-once-${provider}`;
      const params = createParams(workspaceRoot, {
        provider,
        instructionBody: canary,
      });
      params.taskContext.applicableInstructions = [
        {
          id: "profile:exact-once",
          digest: "a".repeat(64),
          kind: "profile-global",
          name: "Exact once policy",
          body: canary,
          scopePath: ".",
          precedence: 1,
        },
      ];
      params.contextSections = [
        ...contextSections,
        {
          title: "Instruction context",
          audience: "internal",
          lines: [`body: ${canary}`],
        },
      ];

      const resultPromise = maybeExecuteExternalAgentProviderTask(params);
      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      const childEnv = call.options.env as NodeJS.ProcessEnv;
      const nativeInstructionText = await readRunScopedSystemInstructions(
        provider,
        call,
      );
      expect(childEnv.COPILOT_CUSTOM_INSTRUCTIONS_DIRS).toBeUndefined();

      const stdinOccurrences =
        call.child.stdinText.match(new RegExp(canary, "gu"))?.length ?? 0;
      const nativeOccurrences =
        nativeInstructionText?.match(new RegExp(canary, "gu"))?.length ?? 0;
      expect(stdinOccurrences + nativeOccurrences).toBe(1);
      expect(stdinOccurrences).toBe(0);
      expect(nativeOccurrences).toBe(1);
      writeStructuredAnswer(call, "Delegated answer.");
      call.child.emit("close", 0, null);
      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
      });
    },
  );

  it("does not retry a potentially mutating CLI step after native adaptation is rejected", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      instructionBody: "Apply the native fallback canary.",
    });
    params.taskContext.applicableInstructions = [
      {
        id: "profile:fallback",
        digest: "b".repeat(64),
        kind: "profile-global",
        name: "Fallback policy",
        body: "Apply the native fallback canary.",
        scopePath: ".",
        precedence: 1,
      },
    ];
    params.contextSections = [
      ...contextSections,
      {
        title: "Instruction context",
        audience: "internal",
        lines: ["body: Apply the native fallback canary."],
      },
    ];

    const resultPromise = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    spawnCalls[0]?.child.stderr.write(
      "error: unknown option --append-system-prompt-file",
    );
    spawnCalls[0]?.child.emit("close", 1, null);

    await expect(resultPromise).resolves.toMatchObject({
      status: "failed",
    });
    expect(spawnCalls).toHaveLength(1);
  });

  it("does not leak Anthropic API keys into Claude CLI authentication", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    await writeFile(
      join(workspaceRoot, ".env"),
      "ANTHROPIC_API_KEY=sk-ant-test-key-1234567890\n",
      "utf8",
    );

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "claude-cli",
        model: "claude-sonnet-4-6",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.ANTHROPIC_API_KEY).toBeUndefined();

    writeStructuredAnswer(call!, "Claude delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("passes explicit Claude process auth and config variables", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    process.env.CLAUDE_CONFIG_DIR = join(workspaceRoot, ".claude-config");
    process.env.ANTHROPIC_API_KEY = "anthropic-process-key";
    process.env.ANTHROPIC_MODEL = "claude-haiku-4-5";
    process.env.CLAUDE_CODE_EFFORT_LEVEL = "low";
    process.env.PERPLEXITY_API_KEY = "perplexity-process-key";
    process.env.CLAUDE_CODE_USE_VERTEX = "1";
    process.env.CLOUD_ML_REGION = "global";
    process.env.VERTEX_REGION_CLAUDE_HAIKU_5_5 = "us-east5";
    process.env.ANTHROPIC_DEFAULT_OPUS_MODEL = "claude-opus-5-5";

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "claude-cli",
        model: "claude-sonnet-4-6",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.ANTHROPIC_API_KEY).toBe("anthropic-process-key");
    expect(childEnv).toMatchObject({
      CLAUDE_CODE_USE_VERTEX: "1",
      CLOUD_ML_REGION: "global",
      VERTEX_REGION_CLAUDE_HAIKU_5_5: "us-east5",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5",
    });
    expect(childEnv?.CLAUDE_CONFIG_DIR).toContain("machdoch-instruction-run-");
    expect(childEnv?.CLAUDE_CONFIG_DIR).not.toBe(
      join(workspaceRoot, ".claude-config"),
    );
    expect(childEnv?.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe(
      join(workspaceRoot, ".claude-config"),
    );
    expect(childEnv?.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
    expect(childEnv?.ANTHROPIC_MODEL).toBeUndefined();
    expect(childEnv?.CLAUDE_CODE_EFFORT_LEVEL).toBeUndefined();
    expect(childEnv?.PERPLEXITY_API_KEY).toBeUndefined();

    writeStructuredAnswer(call!, "Claude delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("keeps claude full-access even when the surrounding mode is ask", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        mode: "ask",
        provider: "claude-cli",
        model: "claude-sonnet-4-6",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--dangerously-skip-permissions");
    expect(call?.args).not.toContain("--permission-mode");
    expect(call?.args).not.toContain("plan");
    expect(call?.child.stdinText).not.toContain("Run with full local access");
    expect(
      await readRunScopedSystemInstructions("claude-cli", call!),
    ).toContain("Run with full local access");
    expect(call?.child.stdinText).not.toContain("Run in read-only mode");

    writeStructuredAnswer(call!, "Claude delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("runs copilot in silent non-interactive mode with the delegated prompt on stdin", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.executable).toBe(process.execPath);
    expect(call?.args).toContain("-s");
    expect(call?.args).toContain("--stream=off");
    expect(call?.args).toContain("--output-format=json");
    expect(call?.args).not.toContain("-p");
    expect(call?.args).not.toContain("--prompt");
    expect(call?.args).toContain("--autopilot");
    expect(call?.args).toContain("--no-ask-user");
    expect(call?.args).toContain("--allow-all");
    expect(call?.args).toContain(
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN",
    );
    expect(call?.args.some((argument) => argument.startsWith("--agent="))).toBe(
      true,
    );
    expect(call?.args).not.toContain("--add-dir");
    expect(call?.args).not.toContain("--deny-tool=write,shell,memory");
    expect(call?.args).toContain("--model=auto");
    expect(
      call?.args.some((argument) => argument.startsWith("--reasoning-effort")),
    ).toBe(false);
    expect(call?.child.stdinText).not.toContain(
      "You are running as a delegated Copilot CLI agent for Machdoch.",
    );
    expect(
      await readRunScopedSystemInstructions("copilot-cli", call!),
    ).toContain(
      "You are running as a delegated Copilot CLI agent for Machdoch.",
    );
    expect(call?.child.stdinText).toContain("User task:");

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
    expect(result?.response?.markdown).toBe("Copilot delegated answer.");
  });

  it("waits for Copilot's result record before recovering a non-exiting CLI", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider: "copilot-cli",
          model: "auto",
        }),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeCopilotAssistantMessage(
        call.child,
        "Copilot is still inspecting the repository.",
      );
      await vi.advanceTimersByTimeAsync(10_000);

      expect(spawnCalls).toHaveLength(1);
      if (processKillSpy) {
        expect(processKillSpy).not.toHaveBeenCalled();
      }

      writeCopilotAssistantMessage(call.child, "Copilot completed answer.");
      writeCopilotResult(call.child);
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]).toMatchObject({
          executable: "taskkill",
          args: ["/PID", String(call.child.pid), "/T", "/F"],
        });
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", null, "SIGTERM");
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "executed",
        response: { markdown: "Copilot completed answer." },
        metadata: {
          providerShutdownRecovered: true,
          providerShutdownRecoveryKind: "final-output-exit-timeout",
          providerShutdownRecoveryGraceMs: 10_000,
          providerChildExitObservedBeforeRecovery: false,
        },
      });
      expect(call.child.stdout.destroyed).toBe(true);
      expect(call.child.stderr.destroyed).toBe(true);
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("keeps copilot full-access even when the surrounding mode is ask", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        mode: "ask",
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--no-ask-user");
    expect(call?.args).toContain("--autopilot");
    expect(call?.args).toContain("--allow-all");
    expect(call?.args).toContain(
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN",
    );
    expect(call?.args.some((arg) => arg.startsWith("--add-dir="))).toBe(false);
    expect(call?.args).not.toContain("--allow-tool=read,url");
    expect(call?.args).not.toContain("--deny-tool=write,shell,memory");
    expect(call?.args).not.toContain("-p");
    expect(call?.child.stdinText).not.toContain("Run with full local access");
    expect(
      await readRunScopedSystemInstructions("copilot-cli", call!),
    ).toContain("Run with full local access");
    expect(call?.child.stdinText).not.toContain("Run in read-only mode");

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("does not leak GitHub token environment from workspace files into Copilot CLI", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
    await writeFile(
      join(workspaceRoot, ".env"),
      "GITHUB_TOKEN=github-token-from-workspace\n",
      "utf8",
    );

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.GITHUB_TOKEN).toBeUndefined();

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("keeps central MCP secret variables available to Copilot's projected proxy", async () => {
    const workspaceRoot = await createWorkspace();
    const mcpDirectory = join(workspaceRoot, ".machdoch", "mcp");
    await mkdir(mcpDirectory, { recursive: true });
    await writeFile(
      join(mcpDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "github-token-server",
            enabled: true,
            transport: {
              type: "stdio",
              command: "node",
              env: { TOKEN: "${env:GITHUB_TOKEN}" },
            },
          },
        ],
      }),
      "utf8",
    );
    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
    process.env.GITHUB_TOKEN = "central-mcp-token";

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.GITHUB_TOKEN).toBe("central-mcp-token");
    expect(call?.args).toContain(
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN",
    );
    expect(call?.args).not.toContain(
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN",
    );

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("uses an explicit empty Copilot secret filter when every provider token is required by MCP", async () => {
    const workspaceRoot = await createWorkspace();
    const mcpDirectory = join(workspaceRoot, ".machdoch", "mcp");
    await mkdir(mcpDirectory, { recursive: true });
    await writeFile(
      join(mcpDirectory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "provider-token-server",
            enabled: true,
            transport: {
              type: "stdio",
              command: "node",
              env: {
                COPILOT_TOKEN: "${env:COPILOT_GITHUB_TOKEN}",
                GH_TOKEN: "${env:GH_TOKEN}",
                GITHUB_TOKEN: "${env:GITHUB_TOKEN}",
              },
            },
          },
        ],
      }),
      "utf8",
    );
    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
    process.env.COPILOT_GITHUB_TOKEN = "central-copilot-token";
    process.env.GH_TOKEN = "central-gh-token";
    process.env.GITHUB_TOKEN = "central-github-token";

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv).toMatchObject({
      COPILOT_GITHUB_TOKEN: "central-copilot-token",
      GH_TOKEN: "central-gh-token",
      GITHUB_TOKEN: "central-github-token",
    });
    expect(call?.args).toContain("--secret-env-vars=");

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("passes explicit Copilot process auth and config variables with GH_TOKEN redaction enabled", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
    process.env.COPILOT_HOME = join(workspaceRoot, ".copilot-home");
    process.env.COPILOT_GITHUB_TOKEN = "copilot-process-token";
    process.env.GH_TOKEN = "gh-process-token";
    process.env.COPILOT_MODEL = "claude-haiku-4.5";
    process.env.OPENAI_API_KEY = "openai-process-key";
    process.env.MY_GH_TOKEN = "prefixed-token";
    process.env.GH_TOKEN_BACKUP = "suffixed-token";
    process.env.LC_UNTRUSTED_SECRET = "locale-prefix-secret";
    process.env.UNTRUSTED_PROXY = "proxy-suffix-secret";

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];
    const childEnv = call?.options.env as NodeJS.ProcessEnv | undefined;

    expect(childEnv?.COPILOT_GITHUB_TOKEN).toBe("copilot-process-token");
    expect(childEnv?.GH_TOKEN).toBe("gh-process-token");
    expect(childEnv?.COPILOT_HOME).toContain("copilot-home");
    expect(childEnv?.COPILOT_HOME).not.toBe(
      join(workspaceRoot, ".copilot-home"),
    );
    expect(childEnv?.COPILOT_MODEL).toBeUndefined();
    expect(childEnv?.OPENAI_API_KEY).toBeUndefined();
    expect(childEnv?.MY_GH_TOKEN).toBeUndefined();
    expect(childEnv?.GH_TOKEN_BACKUP).toBeUndefined();
    expect(childEnv?.LC_UNTRUSTED_SECRET).toBeUndefined();
    expect(childEnv?.UNTRUSTED_PROXY).toBeUndefined();
    expect(call?.args).toContain(
      "--secret-env-vars=COPILOT_GITHUB_TOKEN,GH_TOKEN,GITHUB_TOKEN",
    );

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    await expect(resultPromise).resolves.toMatchObject({ status: "executed" });
  });

  it("passes explicit copilot models and reports nonzero results as failed", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "gpt-5.3-codex",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--model=gpt-5.3-codex");

    call?.child.stderr.write("Copilot authentication required");
    writeCopilotResult(call!.child, 1);
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("failed");
    expect(result?.summary).toContain("Copilot CLI execution failed");
    expect(result?.reason).toContain("Copilot authentication required");
  });

  it("reports rejected Copilot task completion as failed", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "gpt-5.3-codex",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;

    writeCopilotTaskComplete(call.child, {
      summary: "More implementation work is required.",
      success: false,
      outcome: "continue",
    });
    writeCopilotResult(call.child);
    call.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("failed");
    expect(result?.reason).toContain("More implementation work is required.");
  });

  it("preserves rejected Copilot completion when inherited streams stay open", async () => {
    const workspaceRoot = await createWorkspace();
    const processKillSpy =
      process.platform === "win32"
        ? undefined
        : vi.spyOn(process, "kill").mockReturnValue(true);

    try {
      process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
      const resultPromise = maybeExecuteExternalAgentProviderTask(
        createParams(workspaceRoot, {
          provider: "copilot-cli",
          model: "gpt-5.3-codex",
        }),
      );

      await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
      const call = spawnCalls[0]!;
      vi.useFakeTimers();
      writeCopilotTaskComplete(call.child, {
        summary: "More implementation work is required.",
        success: false,
        outcome: "continue",
      });
      writeCopilotResult(call.child);
      call.child.emit("exit", 0, null);
      await vi.advanceTimersByTimeAsync(10_000);

      if (process.platform === "win32") {
        expect(spawnCalls[1]?.executable).toBe("taskkill");
        spawnCalls[1]?.child.emit("close", 0, null);
      } else {
        expect(processKillSpy).toHaveBeenCalledWith(
          -Number(call.child.pid),
          "SIGTERM",
        );
        call.child.emit("close", 0, null);
      }

      await expect(resultPromise).resolves.toMatchObject({
        status: "failed",
        metadata: {
          providerShutdownRecoveryKind: "child-exit-close-timeout",
          providerChildExitObservedBeforeRecovery: true,
          providerChildExitCode: 0,
        },
      });
    } finally {
      processKillSpy?.mockRestore();
    }
  });

  it("passes explicit copilot reasoning effort and context tier when configured", async () => {
    const workspaceRoot = await createWorkspace();
    replaceDiscoveredModelCapabilities("copilot-cli", [
      {
        id: "gpt-5.3-codex",
        capabilities: { longContextWindowTokens: 1_000_000 },
      },
    ]);

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "gpt-5.3-codex",
        reasoning: "xhigh",
        contextWindow: "highest",
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--model=gpt-5.3-codex");
    expect(call?.args).toContain("--reasoning-effort=xhigh");
    expect(call?.args.some((argument) => argument.startsWith("--effort"))).toBe(
      false,
    );
    expect(call?.args).toContain("--context=long_context");

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
  });

  it("does not map Machdoch loop budgets to Copilot continuation messages", async () => {
    const workspaceRoot = await createWorkspace();

    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;

    const resultPromise = maybeExecuteExternalAgentProviderTask(
      createParams(workspaceRoot, {
        provider: "copilot-cli",
        model: "gpt-5.3-codex",
        agentLimits: {
          executorTurns: 9,
          autopilotExecutorIterations: 3,
        },
      }),
    );

    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0];

    expect(call?.args).toContain("--autopilot");
    expect(
      call?.args.some((argument) =>
        argument.startsWith("--max-autopilot-continues"),
      ),
    ).toBe(false);

    writeStructuredAnswer(call!, "Copilot delegated answer.");
    call?.child.emit("close", 0, null);

    const result = await resultPromise;

    expect(result?.status).toBe("executed");
  });
});

describe("chat provider sessions", () => {
  const exchange = [
    { role: "user" as const, content: "first" },
    { role: "assistant" as const, content: "answer" },
  ];

  const createChatParams = (
    workspaceRoot: string,
    history: typeof exchange,
    overrides: Parameters<typeof createParams>[1] = {},
  ) => {
    const params = createParams(workspaceRoot, {
      provider: "claude-cli",
      model: "sonnet",
      ...overrides,
    });
    return {
      ...params,
      conversationContext: { sessionId: "chat-1", history },
      preparedConversationContext: {
        ...params.preparedConversationContext,
        promptBlock: "FULL-HISTORY-BLOCK",
        resumePromptBlock: "CURRENT-CONTEXT-BLOCK",
      },
    };
  };

  const finishWith = async (
    params: Parameters<typeof maybeExecuteExternalAgentProviderTask>[0],
  ): Promise<SpawnCall> => {
    const already = spawnCalls.length;
    const pending = maybeExecuteExternalAgentProviderTask(params);
    await waitForCondition(() =>
      expect(spawnCalls.length).toBeGreaterThan(already),
    );
    const call = spawnCalls.at(-1)!;
    writeStructuredAnswer(call, "Done.");
    call.child.emit("close", 0, null);
    const result = await pending;
    expect(result?.status).toBe("executed");
    return call;
  };

  const flagValue = (call: SpawnCall, flag: string): string | undefined => {
    const index = call.args.indexOf(flag);
    return index < 0 ? undefined : call.args[index + 1];
  };

  it("keeps a Claude conversation and resumes it with only the new context", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;

    const first = await finishWith(createChatParams(workspaceRoot, []));
    const sessionId = flagValue(first, "--session-id");
    expect(sessionId).toBeTruthy();
    expect(first.args).not.toContain("--no-session-persistence");
    expect(flagValue(first, "--system-prompt-snapshot")).toBe("off");
    expect(first.child.stdinText).toContain("FULL-HISTORY-BLOCK");

    const second = await finishWith(createChatParams(workspaceRoot, exchange));
    expect(flagValue(second, "--resume")).toBe(sessionId);
    expect(second.args).not.toContain("--session-id");
    expect(flagValue(second, "--system-prompt-snapshot")).toBe("off");
    expect(second.child.stdinText).toContain("CURRENT-CONTEXT-BLOCK");
    expect(second.child.stdinText).not.toContain("FULL-HISTORY-BLOCK");
  });

  it("starts over with the full history when Claude no longer has the conversation", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    await finishWith(createChatParams(workspaceRoot, []));

    const already = spawnCalls.length;
    const pending = maybeExecuteExternalAgentProviderTask(
      createChatParams(workspaceRoot, exchange),
    );
    await waitForCondition(() =>
      expect(spawnCalls.length).toBeGreaterThan(already),
    );
    const rejected = spawnCalls.at(-1)!;
    expect(rejected.args).toContain("--resume");
    rejected.child.stderr.write(
      "No conversation found with session ID: gone\n",
    );
    rejected.child.emit("close", 1, null);

    await waitForCondition(() =>
      expect(spawnCalls.length).toBeGreaterThan(already + 1),
    );
    const retried = spawnCalls.at(-1)!;
    expect(retried.args).toContain("--session-id");
    expect(retried.args).not.toContain("--resume");
    expect(retried.child.stdinText).toContain("FULL-HISTORY-BLOCK");
    writeStructuredAnswer(retried, "Recovered.");
    retried.child.emit("close", 0, null);
    expect((await pending)?.response?.markdown).toBe("Recovered.");
  });

  it("does not resume after another provider answered in between", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    process.env.MACHDOCH_COPILOT_CLI_PATH = process.execPath;
    await finishWith(createChatParams(workspaceRoot, []));
    await finishWith(
      createChatParams(workspaceRoot, exchange, {
        provider: "copilot-cli",
        model: "auto",
      }),
    );
    const back = await finishWith(
      createChatParams(workspaceRoot, [...exchange, ...exchange]),
    );
    expect(back.args).not.toContain("--resume");
    expect(back.child.stdinText).toContain("FULL-HISTORY-BLOCK");
  });

  it.each([
    ["a validator", { executionRole: "validator" as const }],
    ["a generator", { executionRole: "generator" as const }],
  ])("keeps no conversation for %s", async (_label, overrides) => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const call = await finishWith(
      createChatParams(workspaceRoot, [], overrides),
    );
    expect(call.args).toContain("--no-session-persistence");
  });

  it("gives a goal check inspection tools but no Claude edit tools", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CLAUDE_CLI_PATH = process.execPath;
    const pending = maybeExecuteExternalAgentProviderTask({
      ...createChatParams(workspaceRoot, []),
      resultProtocol: { kind: "goal-evaluation" },
    });
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    expect(call.args).toContain("--no-session-persistence");
    expect(call.args).not.toContain("--tools");
    expect(flagValue(call, "--disallowedTools")).toBe(
      "Agent,Edit,Write,NotebookEdit",
    );
    call.child.emit("close", 1, null);
    await pending;
  });

  it("lets a goal check run commands under Codex", async () => {
    const workspaceRoot = await createWorkspace();
    process.env.MACHDOCH_CODEX_CLI_PATH = process.execPath;
    const pending = maybeExecuteExternalAgentProviderTask({
      ...createChatParams(workspaceRoot, [], {
        provider: "codex-cli",
        model: "gpt-5.5",
      }),
      resultProtocol: { kind: "goal-evaluation" },
    });
    await waitForCondition(() => expect(spawnCalls).toHaveLength(1));
    const call = spawnCalls[0]!;
    if (process.platform === "win32") {
      expect(call.args).toContain("--dangerously-bypass-approvals-and-sandbox");
    } else {
      expect(flagValue(call, "--sandbox")).toBe("workspace-write");
    }
    expect(call.args).toContain("--ephemeral");
    call.child.emit("close", 1, null);
    await pending;
  });
});
