import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentControlEndpoint } from "@machdoch/fleet-protocol/task-thinking";
import type {
  AgentModelAdapter,
  AgentModelContinueParams,
  AgentModelStartParams,
  AgentModelToolCall,
  AgentModelTurn,
} from "@machdoch/model-runtime/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentToolDefinition } from "./_helpers/agent-tools-shared.ts";
import { executeTask } from "./execution.ts";
import type { RuntimeConfig } from "./runtime-contract.generated.ts";
import type { TaskExecutionOptions } from "./types.ts";

let workspaceRoot = "";

beforeEach(async () => {
  workspaceRoot = await mkdtemp(join(tmpdir(), "machdoch-loop-"));
});

afterEach(async () => {
  await rm(workspaceRoot, { recursive: true, force: true });
});

const createConfig = (): RuntimeConfig => ({
  workspaceRoot,
  mode: "machdoch",
  provider: "openai",
  model: "gpt-5.5",
  reasoning: "default",
  contextWindow: "default",
  offline: false,
  compatibility: { discoverGithubCustomizations: false },
  providerAvailability: [{ provider: "openai", configured: true }],
  webSearch: {
    activeProvider: "none",
    providerAvailability: [{ provider: "perplexity", configured: false }],
  },
  reviewModel: { mode: "base" },
  internalTaskModel: {
    provider: "unconfigured",
    model: "gpt-5.5",
    reasoning: "default",
  },
});

const call = (
  name: string,
  args: Record<string, unknown> = {},
): AgentModelToolCall => ({ id: randomUUID(), name, arguments: args });

const turn = (...toolCalls: AgentModelToolCall[]): AgentModelTurn => ({
  text: "",
  toolCalls,
});

const finalTurn = (markdown: string): AgentModelTurn =>
  turn(
    call("submit_final_response", {
      summary: markdown,
      status: "completed",
      blockerReason: "",
      markdown,
      highlights: [],
      relatedFiles: [],
      verification: [],
      followUps: [],
    }),
  );

const acceptingTurn = (): AgentModelTurn =>
  turn(
    call("report_autopilot_decision", {
      decision: "complete",
      confidence: "high",
      rationale: "The task is done.",
      missingRequirements: [],
      requiredActions: [],
    }),
  );

const createMonitor = (
  beforeDecision: () => Promise<void> = async () => {},
): AgentModelAdapter => ({
  startTurn: async () => {
    await beforeDecision();
    return acceptingTurn();
  },
  continueTurn: async (): Promise<never> => {
    throw new Error("The monitor decides in one turn.");
  },
});

const createReadTool = (
  name: string,
  read: () => Promise<string>,
): AgentToolDefinition => ({
  spec: {
    name,
    description: `Read ${name}.`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  backingTool: "filesystem",
  riskLevel: "low",
  effect: "read",
  execute: async () => ({
    toolResult: { callId: "", name, output: await read() },
    sections: [],
    traceLines: [],
  }),
});

const run = (
  first: (params: AgentModelStartParams) => Promise<AgentModelTurn>,
  next: (params: AgentModelContinueParams) => Promise<AgentModelTurn>,
  options: Partial<TaskExecutionOptions> = {},
) =>
  executeTask(
    "Work on the fixture.",
    createConfig(),
    { workspaceRoot, prompts: [], skills: [] },
    {
      captureLearnings: false,
      modelAdapter: { startTurn: first, continueTurn: next },
      monitorModelAdapter: createMonitor(),
      ...options,
      conversationContext: {
        sessionId: randomUUID(),
        history: [],
        adaptiveControllerOverride: false,
        ...options.conversationContext,
      },
    },
  );

const createSteering = () => {
  let endpoint: AgentControlEndpoint | undefined;
  return {
    options: {
      onStateChange: ({ agentControl }) => {
        if (agentControl) endpoint = agentControl;
      },
      conversationContext: {
        history: [],
        agentFeatures: { liveControl: true },
      },
    } satisfies Partial<TaskExecutionOptions>,
    send: async (text: string): Promise<void> => {
      const response = await fetch(`${endpoint!.url}/v1/steer`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${endpoint!.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text }),
      });
      expect(response.status).toBe(200);
    },
  };
};

describe("API agent loop", () => {
  it("runs neighbouring reads at the same time and keeps their order", async () => {
    let started = 0;
    let release = (): void => {};
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = (output: string) => async (): Promise<string> => {
      started += 1;
      if (started === 2) release();
      await bothStarted;
      return output;
    };
    const outputs: string[] = [];

    const result = await run(
      async () => turn(call("read_first"), call("read_second")),
      async ({ toolResults }) => {
        outputs.push(...toolResults.map((entry) => entry.output));
        return finalTurn("Both read.");
      },
      {
        additionalToolDefinitions: [
          createReadTool("read_first", read("first")),
          createReadTool("read_second", read("second")),
        ],
      },
    );

    expect(result.status).toBe("executed");
    expect(outputs).toEqual(["first", "second"]);
  });

  it("keeps rarely used tools out of the request until the agent looks them up", async () => {
    const requested: string[] = [];
    const results: { name: string; output: string; isError?: boolean }[] = [];

    const result = await run(
      async ({ tools }) => {
        requested.push(...tools.map((tool) => tool.name));
        return turn(call("search_tools", { query: "encode text base64" }));
      },
      async ({ toolResults }) => {
        results.push(...toolResults);
        return results.length === 1
          ? turn(
              call("call_tool", {
                name: "encode_text",
                arguments: { text: "hello", format: "base64" },
              }),
            )
          : finalTurn("Encoded.");
      },
    );

    expect(result.status).toBe("executed");
    expect(requested).toEqual(
      expect.arrayContaining(["read_file", "search_tools", "call_tool"]),
    );
    expect(requested).not.toContain("encode_text");
    expect(requested.length).toBeLessThan(40);
    expect(results[0]!.output).toContain('"name":"encode_text"');
    expect(results[1]).toMatchObject({
      name: "call_tool",
      output: expect.stringContaining("aGVsbG8="),
    });
  });

  it("answers a message that arrives before the final answer", async () => {
    const steering = createSteering();
    const received: string[][] = [];

    const result = await run(
      async () => {
        await steering.send("Mention the tests too.");
        return finalTurn("First answer.");
      },
      async ({ userMessages, toolResults }) => {
        received.push([...(userMessages ?? [])]);
        expect(toolResults).toMatchObject([
          { name: "submit_final_response", isError: true },
        ]);
        return finalTurn("Answer with the tests.");
      },
      steering.options,
    );

    expect(received).toEqual([["Mention the tests too."]]);
    expect(result.response?.markdown).toBe("Answer with the tests.");
  });

  it("goes on when a message arrives during the final review", async () => {
    const steering = createSteering();
    const prompts: string[] = [];
    let reviews = 0;

    const result = await run(
      async ({ systemPrompt, userPrompt }) => {
        prompts.push(`${systemPrompt}\n${userPrompt}`);
        return finalTurn(`Answer ${prompts.length}.`);
      },
      async (): Promise<never> => {
        throw new Error("No continuation expected.");
      },
      {
        ...steering.options,
        monitorModelAdapter: createMonitor(async () => {
          reviews += 1;
          if (reviews === 1) await steering.send("Also update the changelog.");
        }),
      },
    );

    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Also update the changelog.");
    expect(result.response?.markdown).toBe("Answer 2.");
  });

  it("passes a due reminder along with the next tool results", async () => {
    const received: (readonly string[] | undefined)[] = [];

    await run(
      async () => turn(call("read_slowly")),
      async ({ userMessages }) => {
        received.push(userMessages);
        return finalTurn("Done.");
      },
      {
        reminders: [{ at: Date.now(), text: "Two minutes left." }],
        additionalToolDefinitions: [
          createReadTool("read_slowly", async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            return "done";
          }),
        ],
      },
    );

    expect(received).toEqual([["Two minutes left."]]);
  });
});
