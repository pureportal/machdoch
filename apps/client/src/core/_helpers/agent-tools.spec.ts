import { describe, expect, it } from "vitest";
import {
  withAgentToolPolicy,
  isAgentToolGranted,
} from "./agent-tool-policy.js";
import { cloudTaskToolPolicy } from "../cloud/tool-policy.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import {
  createToolDefinitions,
  executeToolCall,
  resolveActionDecision,
} from "./agent-tools.ts";
import type {
  AgentToolDefinition,
  ConversationMemoryRuntime,
} from "./agent-tools-shared.ts";
import { CORE_AGENT_TOOLS } from "./core-agent-tools.ts";

const createRuntimeConfig = (
  overrides: Partial<RuntimeConfig> = {},
): RuntimeConfig => {
  return {
    workspaceRoot: "c:/Development/machdoch",
    mode: "ask",
    provider: "unconfigured",
    model: "gpt-5.5",
    reasoning: "default",
    contextWindow: "default",
    offline: false,
    compatibility: {
      discoverGithubCustomizations: false,
    },
    providerAvailability: [],
    webSearch: {
      activeProvider: "none",
      providerAvailability: [],
    },
    reviewModel: {
      mode: "base",
    },
    internalTaskModel: {
      provider: "openai",
      model: "gpt-5.5",
      reasoning: "default",
    },
    ...overrides,
  };
};

const memory: ConversationMemoryRuntime = {
  sessionEnabled: false,
  sessionEntries: [],
  globalEnabled: false,
  globalEntries: [],
};

const writeWorkspaceMcpConfig = async (
  workspaceRoot: string,
): Promise<void> => {
  const configDirectory = join(workspaceRoot, ".machdoch", "mcp");

  await mkdir(configDirectory, { recursive: true });
  await writeFile(
    join(configDirectory, "mcp.json"),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        servers: [
          {
            id: "linear",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "https://example.com/linear/mcp/",
            },
          },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
};

describe("resolveActionDecision", () => {
  it("allows read-only actions and blocks writes in ask mode", () => {
    expect(
      resolveActionDecision(
        createRuntimeConfig({ mode: "ask" }),
        "filesystem",
        "low",
        { effect: "read" },
      ).decision,
    ).toBe("allow");

    const writeDecision = resolveActionDecision(
      createRuntimeConfig({ mode: "ask" }),
      "filesystem",
      "low",
      { effect: "write" },
    );

    expect(writeDecision.decision).toBe("blocked");
    expect(writeDecision.reason).toContain("Ask mode");
  });

  it("allows side-effecting function calls in machdoch mode", () => {
    const decision = resolveActionDecision(
      createRuntimeConfig({ mode: "machdoch" }),
      "network",
      "medium",
      { effect: "external-side-effect" },
    );

    expect(decision.decision).toBe("allow");
    expect(decision.reason).toContain("Machdoch mode");
  });
});

describe("createToolDefinitions", () => {
  it("offers the local model only the tools it needs", () => {
    const webSearch: RuntimeConfig["webSearch"] = {
      activeProvider: "tavily",
      providerAvailability: [{ provider: "tavily", configured: true }],
    };
    const rememberEverything: ConversationMemoryRuntime = {
      ...memory,
      sessionEnabled: true,
      workspaceEnabled: true,
      globalEnabled: true,
      chatHistory: [],
    };
    const offeredBy = (provider: RuntimeConfig["provider"]): string[] =>
      createToolDefinitions(
        createRuntimeConfig({ mode: "machdoch", provider, webSearch }),
        rememberEverything,
      ).map((definition) => definition.spec.name);

    const local = offeredBy("local");
    expect(new Set(local)).toEqual(CORE_AGENT_TOOLS);
    expect(offeredBy("openai")).toEqual(expect.arrayContaining(local));
  });

  it("exposes scheduler reads in ask mode and mutations in machdoch mode", () => {
    const askToolNames = createToolDefinitions(
      createRuntimeConfig({ mode: "ask" }),
      memory,
    ).map((definition) => definition.spec.name);
    const machdochToolNames = createToolDefinitions(
      createRuntimeConfig({ mode: "machdoch" }),
      memory,
    ).map((definition) => definition.spec.name);

    expect(askToolNames).toContain("list_scheduled_jobs");
    expect(askToolNames).toContain("list_scheduled_runs");
    expect(askToolNames).toContain("list_scheduler_events");
    expect(askToolNames).toContain("get_active_workspace_agents");
    expect(askToolNames).not.toContain("create_scheduled_job");
    expect(askToolNames).not.toContain("update_scheduled_job");
    expect(askToolNames).not.toContain("emit_scheduler_event");
    expect(askToolNames).not.toContain("run_shell_command");
    expect(machdochToolNames).toContain("create_scheduled_job");
    expect(machdochToolNames).toContain("update_scheduled_job");
    expect(machdochToolNames).toContain("emit_scheduler_event");
    expect(machdochToolNames).toContain("run_shell_command");
  });

  it("exposes guarded read-only MCP calls in ask mode without exposing generic MCP mutations", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "machdoch-agent-mcp-"));
    const originalConfigDir = process.env.MACHDOCH_USER_CONFIG_DIR;

    try {
      process.env.MACHDOCH_USER_CONFIG_DIR = join(
        workspaceRoot,
        ".user-config",
      );
      await writeWorkspaceMcpConfig(workspaceRoot);

      const askToolNames = createToolDefinitions(
        createRuntimeConfig({ mode: "ask", workspaceRoot }),
        memory,
      ).map((definition) => definition.spec.name);
      const machdochToolNames = createToolDefinitions(
        createRuntimeConfig({ mode: "machdoch", workspaceRoot }),
        memory,
      ).map((definition) => definition.spec.name);

      expect(askToolNames).toContain("mcp_discover_capabilities");
      expect(askToolNames).toContain("mcp_call_readonly_tool");
      expect(askToolNames).toContain("mcp_read_resource");
      expect(askToolNames).not.toContain("mcp_call_tool");
      expect(machdochToolNames).toContain("mcp_call_tool");
    } finally {
      if (originalConfigDir === undefined) {
        delete process.env.MACHDOCH_USER_CONFIG_DIR;
      } else {
        process.env.MACHDOCH_USER_CONFIG_DIR = originalConfigDir;
      }

      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });
});

describe("executeToolCall", () => {
  it("does not let action-output handler failures fail the tool call", async () => {
    const streamingTool: AgentToolDefinition = {
      spec: {
        name: "streaming_tool",
        description: "Streams output.",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {},
        },
      },
      backingTool: "shell",
      riskLevel: "low",
      effect: "read",
      execute: async (_args, context) => {
        context.onOutput?.({ stream: "stdout", chunk: "first chunk\n" });

        return {
          toolResult: {
            callId: "tool-call",
            name: "streaming_tool",
            output: "done",
          },
          sections: [],
          traceLines: ["streaming_tool() -> success"],
        };
      },
    };
    const toolDefinitions = new Map<string, AgentToolDefinition>([
      ["streaming_tool", streamingTool],
    ]);

    const result = await executeToolCall(
      createRuntimeConfig(),
      memory,
      undefined,
      toolDefinitions,
      {
        id: "call-1",
        name: "streaming_tool",
        arguments: {},
      },
      () => {
        throw new Error("progress sink failed");
      },
    );

    expect(result.result.toolResult.output).toBe("done");
  });
});

describe("agent tool scopes", () => {
  it("offers sandbox capabilities and rejects a cached tool outside the grant before execution", async () => {
    const config = createRuntimeConfig({ mode: "machdoch" });
    const unrestricted = createToolDefinitions(config, memory);
    const utility = unrestricted.find(
      (tool) => tool.backingTool === "utilities",
    )!;
    expect(
      cloudTaskToolPolicy({
        ...utility,
        spec: { ...utility.spec, name: "run_parallel_agents" },
      }),
    ).toBe(false);
    const scheduler = unrestricted.find(
      (tool) => tool.backingTool === "scheduler",
    )!;
    expect(scheduler).toBeDefined();
    let invoked = false;
    const cached: AgentToolDefinition = {
      ...scheduler,
      execute: async () => {
        invoked = true;
        throw new Error("Must not execute");
      },
    };
    await withAgentToolPolicy(cloudTaskToolPolicy, async () => {
      const granted = createToolDefinitions(config, memory);
      expect(granted.some((tool) => tool.spec.name === "create_file")).toBe(
        true,
      );
      expect(
        granted.some((tool) => tool.spec.name === "run_shell_command"),
      ).toBe(true);
      expect(
        granted.some((tool) => tool.spec.name === "start_browser_session"),
      ).toBe(true);
      expect(
        granted.some((tool) =>
          ["scheduler", "workflows", "mcp", "network", "run"].includes(
            tool.backingTool,
          ),
        ),
      ).toBe(false);
      const denied = await executeToolCall(
        config,
        memory,
        undefined,
        new Map([[cached.spec.name, cached]]),
        { id: "denied", name: cached.spec.name, arguments: {} },
      );
      expect(denied.result.toolResult.isError).toBe(true);
      expect(invoked).toBe(false);
    });
    expect(
      createToolDefinitions(config, memory).map((tool) => tool.spec.name),
    ).toEqual(unrestricted.map((tool) => tool.spec.name));
  });

  it("isolates concurrent policies and prevents nested scopes from widening their parent", async () => {
    const definitions = createToolDefinitions(
      createRuntimeConfig({ mode: "machdoch" }),
      memory,
    );
    const read = definitions.find((tool) => tool.spec.name === "read_file")!;
    const write = definitions.find((tool) => tool.spec.name === "create_file")!;
    const results = await Promise.all([
      withAgentToolPolicy(
        (tool) => tool.effect === "read",
        async () => {
          await Promise.resolve();
          return withAgentToolPolicy(
            () => true,
            async () => {
              await Promise.resolve();
              return [isAgentToolGranted(read), isAgentToolGranted(write)];
            },
          );
        },
      ),
      withAgentToolPolicy(
        (tool) => tool.spec.name === "create_file",
        async () => {
          await Promise.resolve();
          return [isAgentToolGranted(read), isAgentToolGranted(write)];
        },
      ),
    ]);
    expect(results).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(isAgentToolGranted(write)).toBe(true);
  });
});
