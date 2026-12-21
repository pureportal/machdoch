import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CloudCliProvider } from "@machdoch/fleet-protocol/cloud-providers";
import { writeFakeCli } from "./cli-fixture";
import { CliModelFailure, createCliModelAdapter } from "./cli-model";

const parameters = {
  model: "sonnet",
  systemPrompt: "Answer briefly.",
  userPrompt: "What is planned?",
  tools: [],
};
let directory: string;
let home: string;

function adapter(provider: CloudCliProvider, executable: string) {
  return createCliModelAdapter(
    { provider, model: "sonnet", connection: { executable, home } },
    {},
  );
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "cli-model-test-"));
  home = join(directory, "provider-home");
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

describe("cloud CLI model adapter", { timeout: 30_000 }, () => {
  it("runs Claude Code without server secrets and reports total usage", async () => {
    const executable = await writeFakeCli(
      directory,
      "claude",
      `import { readFileSync } from "node:fs";
      const args = process.argv.slice(2);
      const prompt = readFileSync(0, "utf8");
      const system = readFileSync(args[args.indexOf("--system-prompt-file") + 1], "utf8");
      const write = (value) => console.log(JSON.stringify(value));
      write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } } });
      write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } } });
      write({ type: "result", subtype: "success", is_error: false,
        result: JSON.stringify({ prompt, system, tools: args[args.indexOf("--tools") + 1], database: process.env.MACHDOCH_CLOUD_DATABASE_URL ?? null, key: process.env.ANTHROPIC_API_KEY ?? null, home: process.env.CLAUDE_CONFIG_DIR }),
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 3 } });`,
    );
    process.env.MACHDOCH_CLOUD_DATABASE_URL = "postgres://secret";
    process.env.ANTHROPIC_API_KEY = "server-key";
    const deltas: string[] = [];
    try {
      const turn = await adapter("claude-code-cli", executable).startTurn({
        ...parameters,
        onStreamEvent: (event) => {
          if (event.type === "text-delta") deltas.push(event.delta);
        },
      });
      expect(deltas.join("")).toBe("Hello");
      expect(JSON.parse(turn.text)).toEqual({
        prompt: "What is planned?",
        system: "Answer briefly.",
        tools: "",
        database: null,
        key: null,
        home,
      });
      expect(turn.usage?.totalTokens).toBe(20);
      expect(turn.toolCalls).toEqual([]);
    } finally {
      delete process.env.MACHDOCH_CLOUD_DATABASE_URL;
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("returns application function calls without streaming the call block", async () => {
    const fence = "`".repeat(3);
    const executable = await writeFakeCli(
      directory,
      "claude-tools",
      `import { readFileSync } from "node:fs";
      const args = process.argv.slice(2);
      const system = readFileSync(args[args.indexOf("--system-prompt-file") + 1], "utf8");
      const write = (value) => console.log(JSON.stringify(value));
      const text = "Checking.\\n${fence}tool_calls\\n" + JSON.stringify([{ name: "search_issues", arguments: { query: "login" } }]) + "\\n${fence}";
      for (const piece of [text.slice(0, 12), text.slice(12)])
        write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: piece } } });
      write({ type: "result", subtype: "success", is_error: false, result: system.includes("### search_issues") ? text : "missing tools" });`,
    );
    const deltas: string[] = [];
    const turn = await adapter("claude-code-cli", executable).startTurn({
      ...parameters,
      tools: [
        {
          name: "search_issues",
          description: "Search issues.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      onStreamEvent: (event) => {
        if (event.type === "text-delta") deltas.push(event.delta);
      },
    });
    expect(deltas.join("")).toBe("Checking.\n");
    expect(turn.text).toBe("Checking.");
    expect(turn.stopReason).toBe("tool_use");
    expect(turn.toolCalls).toEqual([
      {
        id: expect.stringMatching(/^cli_/),
        name: "search_issues",
        arguments: { query: "login" },
      },
    ]);
  });

  it("returns structured output as JSON text", async () => {
    const executable = await writeFakeCli(
      directory,
      "claude-structured",
      `const args = process.argv.slice(2);
      const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
      console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "",
        structured_output: { approved: schema.required.includes("approved") } }));`,
    );
    const turn = await adapter("claude-code-cli", executable).startTurn({
      ...parameters,
      structuredOutput: {
        name: "review",
        schema: {
          type: "object",
          properties: { approved: { type: "boolean" } },
          required: ["approved"],
        },
      },
    });
    expect(JSON.parse(turn.text)).toEqual({ approved: true });
  });

  it("classifies missing, turned-off and signed-out CLIs", async () => {
    await expect(
      adapter("codex-cli", join(directory, "missing-cli")).startTurn(
        parameters,
      ),
    ).rejects.toMatchObject({ code: "cli_unavailable" });
    const executable = await writeFakeCli(
      directory,
      "claude-signed-out",
      `console.log(JSON.stringify({ type: "result", is_error: true, result: "Invalid API key · Please run /login" }));`,
    );
    const failure = await adapter("claude-code-cli", executable)
      .startTurn(parameters)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CliModelFailure);
    expect((failure as CliModelFailure).code).toBe("cli_authentication");
    process.env.PUREPORTAL_AI_CLI = "disabled";
    try {
      await expect(
        adapter("claude-code-cli", executable).startTurn(parameters),
      ).rejects.toMatchObject({ code: "cli_unavailable" });
    } finally {
      delete process.env.PUREPORTAL_AI_CLI;
    }
  });

  it("stops the CLI when the request is canceled", async () => {
    const executable = await writeFakeCli(
      directory,
      "codex-slow",
      "setInterval(() => {}, 1000);",
    );
    const controller = new AbortController();
    const pending = adapter("codex-cli", executable).startTurn({
      ...parameters,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(new Error("stop")), 500);
    await expect(pending).rejects.toThrow("stop");
  });
});
