import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodexNativeGoalSession, answerUnattendedGoalRequest } from "./codex-native-goal.js";
import type { ExternalAgentCliOutputUpdate } from "./external-agent-cli-output.js";

let decoder: CodexNativeGoalSession;
let messages: Array<Record<string, unknown>>;
let close: ReturnType<typeof vi.fn<() => void>>;
const send = (event: Record<string, unknown>): ExternalAgentCliOutputUpdate =>
  decoder.push(`${JSON.stringify(event)}\n`);
const startGoal = (): void => {
  decoder.start();
  send({ id: 1, result: {} });
  send({ id: 2, result: { thread: { id: "thread-1" } } });
  send({ id: 3, result: { goal: { status: "paused" } } });
  send({ id: 4, result: { turn: { id: "turn-1" } } });
  send({ id: 5, result: { goal: { status: "active" } } });
};

beforeEach(() => {
  messages = [];
  close = vi.fn();
  decoder = new CodexNativeGoalSession(
    {
      objective: "Verify intake",
      prompt: "User steering and the full conversation",
      imagePaths: ["food.png"],
      cwd: process.cwd(),
    },
    {
      write: (message) => {
        messages.push(JSON.parse(message) as Record<string, unknown>);
      },
      closeInput: close,
    },
    () => undefined,
    { model: "gpt-5.5", captureEvidence: true },
  );
});

describe("native Codex goals", () => {
  it("resumes a goal without hydrating its previous turns", () => {
    const session = new CodexNativeGoalSession(
      { objective: "Continue", prompt: "Continue", imagePaths: [], cwd: process.cwd(), resumeThreadId: "stored-thread" },
      { write: (message) => messages.push(JSON.parse(message) as Record<string, unknown>), closeInput: close },
      () => undefined,
      { model: "gpt-5.5", captureEvidence: false },
    );
    try {
      session.start();
      session.push(`${JSON.stringify({ id: 1, result: {} })}\n`);
      expect(messages.find((message) => message.method === "thread/resume")?.params)
        .toMatchObject({ threadId: "stored-thread", excludeTurns: true });
      session.push(`${JSON.stringify({ id: 2, result: { thread: { id: "stored-thread" } } })}\n`);
      expect(messages.find((message) => message.method === "thread/goal/set")?.params)
        .toMatchObject({ threadId: "stored-thread", status: "paused" });
    } finally {
      session.dispose();
    }
  });

  const completeGoal = (): ExternalAgentCliOutputUpdate => {
    send({
      method: "thread/goal/updated",
      params: { threadId: "thread-1", goal: { status: "complete" } },
    });
    return send({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      },
    });
  };

  it("creates a provider goal and supplies context before enabling continuation", () => {
    startGoal();
    expect(messages.map((message) => message.method)).toEqual([
      "initialize",
      "initialized",
      "thread/start",
      "thread/goal/set",
      "turn/start",
      "thread/goal/set",
      "account/rateLimits/read",
    ]);
    expect(messages[2]?.params).toMatchObject({
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      ephemeral: false,
      allowProviderModelFallback: false,
    });
    expect(messages[3]?.params).toEqual({
      threadId: "thread-1",
      objective: "Verify intake",
      status: "paused",
      origin: "user",
    });
    expect(messages[4]?.params).toMatchObject({
      input: [
        { type: "text", text: "User steering and the full conversation" },
        { type: "localImage", path: "food.png" },
      ],
    });
    expect(messages[5]?.params).toEqual({
      threadId: "thread-1",
      status: "active",
      origin: "user",
    });
    expect(close).not.toHaveBeenCalled();
  });

  it("waits through provider continuation and preserves final output, evidence and cumulative usage", () => {
    startGoal();
    send({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        item: {
          id: "tool-1",
          type: "commandExecution",
          aggregatedOutput: "All intake tests pass",
          exitCode: 0,
        },
      },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      },
    });
    expect(decoder.hasTerminalResult()).toBe(false);
    expect(close).not.toHaveBeenCalled();
    send({
      method: "turn/started",
      params: { threadId: "thread-1", turn: { id: "turn-2" } },
    });
    send({
      method: "thread/tokenUsage/updated",
      params: {
        threadId: "thread-1",
        tokenUsage: {
          total: {
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
            cachedInputTokens: 30,
            reasoningOutputTokens: 5,
          },
        },
      },
    });
    send({
      method: "thread/goal/updated",
      params: { threadId: "thread-1", goal: { status: "complete" } },
    });
    expect(close).not.toHaveBeenCalled();
    send({
      method: "item/completed",
      params: {
        threadId: "thread-1",
        item: {
          id: "answer",
          type: "agentMessage",
          text: "Every intake requirement is verified.",
        },
      },
    });
    expect(
      send({
        method: "turn/completed",
        params: {
          threadId: "thread-1",
          turn: { id: "turn-2", status: "completed" },
        },
      }).resultExitCode,
    ).toBe(0);
    expect(decoder.getFinalOutput()).toBe(
      "Every intake requirement is verified.",
    );
    expect(decoder.getToolCallCount()).toBe(1);
    expect(decoder.getToolEvidence()).toContain("All intake tests pass");
    expect(decoder.getModelCallCount()).toBe(2);
    expect(decoder.getUsage()).toMatchObject({
      totalTokens: 120,
      cachedInputTokens: 30,
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("reports limits, plan, diff, work and usage while the goal runs", () => {
    startGoal();
    expect(messages.at(-1)?.method).toBe("account/rateLimits/read");
    send({
      id: messages.at(-1)!.id,
      result: {
        rateLimits: {
          primary: {
            usedPercent: 42,
            windowDurationMins: 300,
            resetsAt: 1793362800,
          },
          secondary: { usedPercent: 10, windowDurationMins: 10_080 },
        },
      },
    });
    send({
      method: "account/rateLimits/updated",
      params: {
        rateLimits: { primary: { usedPercent: 55, windowDurationMins: 300 } },
      },
    });
    send({
      method: "turn/plan/updated",
      params: {
        threadId: "thread-1",
        plan: [
          { step: "Read intake", status: "completed" },
          { step: "Run tests", status: "inProgress" },
        ],
      },
    });
    send({
      method: "turn/diff/updated",
      params: {
        threadId: "thread-1",
        diff: "diff --git a/src/intake.ts b/src/intake.ts\n--- a/src/intake.ts\n+++ b/src/intake.ts\n@@ -1 +1 @@\n-old\n+new\n",
      },
    });
    send({
      method: "item/started",
      params: {
        threadId: "thread-1",
        item: { id: "cmd-1", type: "commandExecution", command: "pnpm test" },
      },
    });
    send({
      method: "thread/tokenUsage/updated",
      params: {
        threadId: "thread-1",
        tokenUsage: {
          total: {
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
            cachedInputTokens: 30,
            reasoningOutputTokens: 5,
          },
          last: { inputTokens: 70 },
          modelContextWindow: 872_000,
        },
      },
    });

    expect(decoder.live.snapshot()).toMatchObject({
      provider: "codex-cli",
      transport: "app-server",
      capabilities: ["steer", "interrupt"],
      model: "gpt-5.5",
      limits: [
        { id: "codex-primary", label: "5-hour limit", usedPercent: 55 },
        { id: "codex-secondary", label: "Weekly limit", usedPercent: 10 },
      ],
      plan: [
        { text: "Read intake", status: "completed" },
        { text: "Run tests", status: "in_progress" },
      ],
      fileChanges: [{ path: "src/intake.ts", additions: 1, deletions: 1 }],
      tasks: [
        { id: "cmd-1", kind: "shell", description: "pnpm test", status: "running" },
      ],
      usage: {
        inputTokens: 100,
        outputTokens: 20,
        contextUsedTokens: 70,
        contextWindowTokens: 872_000,
      },
    });
  });

  it("keeps running when the account has no plan limits to read", () => {
    startGoal();
    send({
      id: messages.at(-1)!.id,
      error: { message: "Rate limits are unavailable for API keys." },
    });
    expect(decoder.hasTerminalResult()).toBe(false);
    expect(close).not.toHaveBeenCalled();
    expect(decoder.live.snapshot().limits).toBeUndefined();
  });

  it("does not mistake the initial paused goal for a terminal result", () => {
    decoder.start();
    send({ id: 1, result: {} });
    send({ id: 2, result: { thread: { id: "thread-1" } } });
    send({ id: 3, result: { goal: { status: "paused" } } });
    send({ id: 4, result: { turn: { id: "turn-1" } } });
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      },
    });
    expect(decoder.hasTerminalResult()).toBe(false);
    send({ id: 5, result: { goal: { status: "active" } } });
    expect(close).not.toHaveBeenCalled();
  });

  it.each(["blocked", "paused", "usageLimited", "budgetLimited"])(
    "settles native %s after the final turn",
    (status) => {
      startGoal();
      send({
        method: "turn/completed",
        params: {
          threadId: "thread-1",
          turn: { id: "turn-1", status: "completed" },
        },
      });
      expect(
        send({
          method: "thread/goal/updated",
          params: { threadId: "thread-1", goal: { status } },
        }).resultExitCode,
      ).toBe(0);
      expect(close).toHaveBeenCalledOnce();
    },
  );

  describe("steering", () => {
    const steering = () => decoder.live.snapshot().steering;
    const completeTurn = (id: string) =>
      send({
        method: "turn/completed",
        params: { threadId: "thread-1", turn: { id, status: "completed" } },
      });
    const beginTurn = (id: string) =>
      send({
        method: "turn/started",
        params: { threadId: "thread-1", turn: { id } },
      });

    it("sends a message into the running turn", () => {
      startGoal();
      expect(decoder.live.snapshot().capabilities).toEqual([
        "steer",
        "interrupt",
      ]);
      decoder.controls.steer?.("Skip the docs.");
      const request = messages.at(-1)!;
      expect(request).toMatchObject({
        method: "turn/steer",
        params: {
          threadId: "thread-1",
          expectedTurnId: "turn-1",
          input: [{ type: "text", text: "Skip the docs." }],
        },
      });
      expect(steering()).toMatchObject([{ status: "pending" }]);
      send({ id: request.id, result: { turnId: "turn-1" } });
      expect(steering()).toMatchObject([
        { text: "Skip the docs.", status: "delivered" },
      ]);
    });

    it("holds a message between turns for the goal's next turn", () => {
      startGoal();
      completeTurn("turn-1");
      const sent = messages.length;
      decoder.controls.steer?.("Skip the docs.");
      expect(messages).toHaveLength(sent);
      beginTurn("turn-2");
      expect(messages.at(-1)).toMatchObject({
        method: "turn/steer",
        params: { expectedTurnId: "turn-2" },
      });
    });

    it("sends a message again when its turn ended before reading it", () => {
      startGoal();
      decoder.controls.steer?.("Skip the docs.");
      const rejected = messages.at(-1)!;
      completeTurn("turn-1");
      send({ id: rejected.id, error: { message: "no active turn to steer" } });
      expect(steering()).toMatchObject([{ status: "pending" }]);
      beginTurn("turn-2");
      expect(messages.at(-1)).toMatchObject({
        method: "turn/steer",
        params: { expectedTurnId: "turn-2" },
      });
    });

    it("keeps the goal running when Codex refuses a message", () => {
      startGoal();
      decoder.controls.steer?.("Skip the docs.");
      send({ id: messages.at(-1)!.id, error: { message: "cannot steer" } });
      expect(steering()).toMatchObject([
        { status: "failed", error: "cannot steer" },
      ]);
      expect(decoder.hasTerminalResult()).toBe(false);
    });

    it("reports a message the goal never read and takes no more", () => {
      startGoal();
      completeTurn("turn-1");
      decoder.controls.steer?.("Skip the docs.");
      send({
        method: "thread/goal/updated",
        params: { threadId: "thread-1", goal: { status: "complete" } },
      });
      expect(close).toHaveBeenCalledOnce();
      expect(steering()).toMatchObject([{ status: "failed" }]);
      expect(decoder.live.snapshot().capabilities).toEqual([]);
      expect(() => decoder.controls.steer?.("late")).toThrow("finished");
    });

    it("offers no live controls without a host to use them", () => {
      const session = new CodexNativeGoalSession(
        { objective: "Go", prompt: "Go", imagePaths: [], cwd: process.cwd() },
        { write: () => undefined, closeInput: close },
        () => undefined,
        { model: "gpt-5.5", captureEvidence: false, unattended: true },
      );
      expect(session.live.snapshot().capabilities).toEqual([]);
      session.dispose();
    });
  });

  it("pauses the provider goal and interrupts its active turn on cancellation", () => {
    startGoal();
    decoder.interrupt();
    expect(messages.at(-2)).toMatchObject({
      method: "thread/goal/set",
      params: { status: "paused" },
    });
    expect(messages.at(-1)).toMatchObject({
      method: "turn/interrupt",
      params: { threadId: "thread-1", turnId: "turn-1" },
    });
  });

  it("keeps a newer goal notification when an activation response arrives late", () => {
    decoder.start();
    send({ id: 1, result: {} });
    send({ id: 2, result: { thread: { id: "thread-1" } } });
    send({ id: 3, result: { goal: { status: "paused" } } });
    send({ id: 4, result: { turn: { id: "turn-1" } } });
    send({
      method: "thread/goal/updated",
      params: { threadId: "thread-1", goal: { status: "complete" } },
    });
    send({ id: 5, result: { goal: { status: "active" } } });
    expect(close).not.toHaveBeenCalled();
    expect(
      send({
        method: "turn/completed",
        params: {
          threadId: "thread-1",
          turn: { id: "turn-1", status: "completed" },
        },
      }).resultExitCode,
    ).toBe(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not reopen a turn when its start response arrives after completion", () => {
    decoder.start();
    send({ id: 1, result: {} });
    send({ id: 2, result: { thread: { id: "thread-1" } } });
    send({ id: 3, result: { goal: { status: "paused" } } });
    send({
      method: "turn/started",
      params: { threadId: "thread-1", turn: { id: "turn-1" } },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: "thread-1",
        turn: { id: "turn-1", status: "completed" },
      },
    });
    send({ id: 4, result: { turn: { id: "turn-1" } } });
    send({ id: 5, result: { goal: { status: "active" } } });
    expect(
      send({
        method: "thread/goal/updated",
        params: { threadId: "thread-1", goal: { status: "complete" } },
      }).resultExitCode,
    ).toBe(0);
    expect(decoder.getModelCallCount()).toBe(1);
    expect(close).toHaveBeenCalledOnce();
  });

  it("rejects an unknown goal status instead of treating it as completed", () => {
    startGoal();
    expect(
      send({
        method: "thread/goal/updated",
        params: { threadId: "thread-1", goal: { status: "invalid" } },
      }).resultExitCode,
    ).toBe(1);
    expect(decoder.getFailureMessage()).toContain("invalid goal status");
  });

  it("fails explicitly when the CLI does not implement the goal API", () => {
    startGoal();
    expect(
      send({
        id: 5,
        error: { code: -32601, message: "Unknown method thread/goal/set" },
      }).resultExitCode,
    ).toBe(1);
    expect(decoder.getFailureMessage()).toContain(
      "Unknown method thread/goal/set",
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("rejects invalid protocol and premature process exit", () => {
    expect(decoder.finish().resultExitCode).toBe(1);
    expect(decoder.getFailureMessage()).toContain("before its native goal");
  });

  it("handles partial JSON and ignores notifications from other threads", () => {
    startGoal();
    decoder.push('{"method":"thread/goal/updated",');
    decoder.push(
      '"params":{"threadId":"other-thread","goal":{"status":"complete"}}}\n',
    );
    expect(decoder.hasTerminalResult()).toBe(false);
    expect(decoder.push("invalid json\n").resultExitCode).toBe(1);
  });

  it.each([32_767, 4_000_000])(
    "continues after oversized tool output delivered in %s-character chunks",
    (chunkSize) => {
      startGoal();
      const source = `${JSON.stringify({
        method: "item/completed",
        params: {
          threadId: "thread-1",
          item: {
            id: "large-tool",
            type: "commandExecution",
            aggregatedOutput: "x".repeat(2_100_000) + "\nAll tests passed.",
            exitCode: 0,
          },
        },
      })}\n`;
      for (let offset = 0; offset < source.length; offset += chunkSize)
        expect(
          decoder.push(source.slice(offset, offset + chunkSize)).resultExitCode,
        ).toBeUndefined();
      expect(decoder.getToolCallCount()).toBe(1);
      expect(decoder.getToolEvidence()).toContain("All tests passed.");
      expect(decoder.getToolEvidence()).toContain('"outputTruncated":true');
      expect(decoder.getToolEvidence().length).toBeLessThanOrEqual(32_000);
      expect(completeGoal().resultExitCode).toBe(0);
      expect(decoder.getFailureMessage()).toBeUndefined();
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it("processes batches larger than the old message limit without a cumulative output limit", () => {
    startGoal();
    const source = Array.from(
      { length: 1_100 },
      (_, index) =>
        JSON.stringify({
          method: "item/completed",
          params: {
            threadId: "thread-1",
            item: {
              id: String(index),
              type: "commandExecution",
              aggregatedOutput: "x".repeat(2_000),
              exitCode: 0,
            },
          },
        }) + "\n",
    ).join("");
    expect(source.length).toBeGreaterThan(2_000_000);
    expect(decoder.push(source).resultExitCode).toBeUndefined();
    expect(decoder.getToolCallCount()).toBe(1_100);
    expect(decoder.getToolEvidence().length).toBeLessThanOrEqual(32_000);
    expect(completeGoal().resultExitCode).toBe(0);
  });

  it.each(["x", "\u0000"])(
    "bounds oversized assistant output without blocking completion (%j)",
    (character) => {
      startGoal();
      const update = send({
        method: "item/completed",
        params: {
          threadId: "thread-1",
          item: {
            id: "answer",
            type: "agentMessage",
            text: character.repeat(2_100_000) + "Final verification passed.",
          },
        },
      });
      expect(update.displayText.join("").length).toBeLessThan(512_000);
      expect(decoder.getFinalOutput()).toContain("Final verification passed.");
      expect(completeGoal().resultExitCode).toBe(0);
    },
  );

  it("preserves a terminal result when large or malformed data arrives later", () => {
    startGoal();
    expect(completeGoal().resultExitCode).toBe(0);
    expect(decoder.push("x".repeat(2_100_000) + "\n")).toEqual({
      displayText: [],
    });
    expect(decoder.finish().resultExitCode).toBeUndefined();
    expect(decoder.getFailureMessage()).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps output already decoded when a later message is malformed", () => {
    startGoal();
    const source =
      JSON.stringify({
        method: "item/completed",
        params: {
          threadId: "thread-1",
          item: { id: "answer", type: "agentMessage", text: "Work is saved." },
        },
      }) + "\ninvalid\n";
    expect(decoder.push(source)).toMatchObject({
      displayText: ["Work is saved.\n\n"],
      resultExitCode: 1,
    });
    expect(decoder.getFailureMessage()).toContain("invalid goal protocol");
    expect(decoder.push("x".repeat(2_100_000))).toEqual({ displayText: [] });
    expect(decoder.getFailureMessage()).toContain("invalid goal protocol");
    expect(close).toHaveBeenCalledOnce();
  });

  it("decodes a final control message without a trailing newline at EOF", () => {
    startGoal();
    send({
      method: "thread/goal/updated",
      params: { threadId: "thread-1", goal: { status: "complete" } },
    });
    decoder.push(
      JSON.stringify({
        method: "turn/completed",
        params: {
          threadId: "thread-1",
          turn: { id: "turn-1", status: "completed" },
        },
      }),
    );
    expect(decoder.finish().resultExitCode).toBe(0);
    expect(decoder.getFailureMessage()).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
  });

  it("fails once when a process exits midway through a protocol message", () => {
    startGoal();
    decoder.push('{"method":"turn/completed","params":');
    expect(decoder.finish().resultExitCode).toBe(1);
    expect(decoder.getFailureMessage()).toContain("invalid goal protocol");
    expect(decoder.finish().resultExitCode).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("answerUnattendedGoalRequest", () => {
  it("keeps an unattended goal going instead of failing on requests", () => {
    expect(
      answerUnattendedGoalRequest("item/tool/requestUserInput", {
        questions: [{ id: "lang", question: "Which language?" }, { question: "Tests?" }],
      }),
    ).toEqual({
      result: {
        answers: {
          lang: { answers: [expect.stringContaining("Choose the most reasonable option")] },
          q2: { answers: [expect.stringContaining("Choose the most reasonable option")] },
        },
      },
    });
    expect(answerUnattendedGoalRequest("item/commandExecution/requestApproval", {})).toEqual({ result: { decision: "accept" } });
    expect(answerUnattendedGoalRequest("mcpServer/elicitation/request", {})).toMatchObject({ result: { action: "decline" } });
    expect(answerUnattendedGoalRequest("account/chatgptAuthTokens/refresh", {})).toMatchObject({ error: { code: -32601 } });
  });
});
