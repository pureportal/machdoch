import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AgentControlEndpoint,
  AgentLiveState,
} from "@machdoch/fleet-protocol/task-thinking";
import { startApiLiveSession } from "./api-live-session.js";
import type { AgentToolExecutionContext } from "./agent-tools-shared.js";
import { TurnInbox } from "./turn-inbox.js";

const createSession = async (questionTimeoutMs: number | undefined) => {
  const lives: AgentLiveState[] = [];
  const controls: (AgentControlEndpoint | null)[] = [];
  const inbox = new TurnInbox();
  const interrupt = vi.fn();
  const session = await startApiLiveSession({
    provider: "anthropic",
    model: "claude-opus-5-5",
    questionTimeoutMs,
    inbox,
    interrupt,
    publish: (extras) => {
      if (extras.agentLive) lives.push(extras.agentLive);
      if (extras.agentControl !== undefined) controls.push(extras.agentControl);
    },
  });
  return { session, lives, controls, inbox, interrupt };
};

const createContext = (signal?: AbortSignal): AgentToolExecutionContext =>
  ({
    workspaceRoot: process.cwd(),
    memory: {},
    ...(signal ? { signal } : {}),
  }) as unknown as AgentToolExecutionContext;

const waitForPendingQuestion = async (lives: AgentLiveState[]) => {
  await vi.waitFor(() => {
    expect(lives.at(-1)?.question?.status).toBe("pending");
  });
  return lives.at(-1)!.question!;
};

const post = (
  endpoint: AgentControlEndpoint,
  action: "answer" | "steer" | "interrupt",
  body: Record<string, unknown>,
) =>
  fetch(`${endpoint.url}/v1/${action}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${endpoint.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

describe("API live session", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the question on the live card and returns the user's answer", async () => {
    const { session, lives, controls } = await createSession(600_000);
    const call = session.askUserTool.execute(
      {
        questions: [
          {
            question: "Which database?",
            header: "Database",
            options: ["Postgres", "SQLite"],
          },
        ],
      },
      createContext(),
    );

    const question = await waitForPendingQuestion(lives);
    expect(lives.at(-1)).toMatchObject({
      provider: "anthropic",
      transport: "api",
    });
    expect(question.items[0]).toMatchObject({
      id: "q1",
      header: "Database",
      options: [{ label: "Postgres" }, { label: "SQLite" }],
      allowOther: true,
    });
    expect(question.expiresAt).toBeGreaterThan(Date.now());
    const endpoint = controls[0]!;
    expect(endpoint.capabilities).toEqual(["steer", "interrupt", "answer"]);

    const stale = await post(endpoint, "answer", {
      questionId: "native-0",
      answers: { q1: "Postgres" },
    });
    expect(stale.status).toBe(409);
    const answered = await post(endpoint, "answer", {
      questionId: question.id,
      answers: { q1: "Postgres" },
    });
    expect(answered.status).toBe(200);

    const result = await call;
    expect(JSON.parse(result.toolResult.output)).toEqual({
      status: "answered",
      answers: [{ question: "Which database?", answer: "Postgres" }],
    });
    expect(lives.at(-1)?.question).toMatchObject({
      status: "answered",
      answers: { q1: "Postgres" },
    });

    await session.close();
    expect(controls.at(-1)).toBeNull();
  });

  it("tells the agent to decide on its own when the question times out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { session, lives } = await createSession(60_000);
    const call = session.askUserTool.execute(
      { questions: [{ question: "Keep the old API?" }] },
      createContext(),
    );
    await waitForPendingQuestion(lives);

    await vi.advanceTimersByTimeAsync(60_000);

    const result = await call;
    expect(JSON.parse(result.toolResult.output)).toMatchObject({
      status: "unanswered",
      note: expect.stringContaining("did not answer within 1 minute"),
    });
    expect(lives.at(-1)?.question?.status).toBe("expired");
    await session.close();
  });

  it("cancels the question when the run stops", async () => {
    const abort = new AbortController();
    const { session, lives } = await createSession(undefined);
    const call = session.askUserTool.execute(
      { questions: [{ question: "Deploy now?" }] },
      createContext(abort.signal),
    );
    const question = await waitForPendingQuestion(lives);
    expect(question.expiresAt).toBeUndefined();

    abort.abort();

    const result = await call;
    expect(result.toolResult.isError).toBe(true);
    expect(lives.at(-1)?.question?.status).toBe("cancelled");
    await session.close();
  });

  it("hands a steering message to the next model call", async () => {
    const { session, lives, controls, inbox } = await createSession(undefined);

    const sent = await post(controls[0]!, "steer", { text: "Use tabs." });
    expect(sent.status).toBe(200);
    expect(inbox.hasUserMessages).toBe(true);
    expect(inbox.take()).toEqual(["Use tabs."]);
    expect(inbox.hasUserMessages).toBe(false);

    await session.close();
    expect(lives.at(-1)?.steering).toMatchObject([
      { text: "Use tabs.", status: "delivered" },
    ]);
  });

  it("says so when the run ends before the agent read a message", async () => {
    const { session, lives, controls } = await createSession(undefined);

    await post(controls[0]!, "steer", { text: "Too late." });
    await session.close();

    expect(lives.at(-1)?.steering).toMatchObject([
      { text: "Too late.", status: "failed" },
    ]);
  });

  it("stops the run on request", async () => {
    const { session, controls, interrupt } = await createSession(undefined);

    await post(controls[0]!, "interrupt", {});

    expect(interrupt).toHaveBeenCalledOnce();
    await session.close();
  });
});
