import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AgentLiveQuestion, AgentLiveState } from "@machdoch/fleet-protocol/task-thinking";
import { afterEach, expect, it, vi } from "vitest";
import { AgentLiveSummary, AgentRunStatusButton } from "./agent-live-panel";
import { AgentLiveDetails } from "./agent-live-details";
import { AgentQuestionCard } from "./agent-question-card";
import { FollowUpSuggestions } from "./follow-up-suggestions";
import { AgentLiveRunDetails, formatQuestionAnswers } from "./agent-live-run-details";

afterEach(cleanup);

const NOW = Date.parse("2026-10-29T12:00:00Z");
const live: AgentLiveState = {
  provider: "claude-cli",
  transport: "stream-json",
  capabilities: ["steer", "interrupt", "stop-task"],
  model: "opus",
  fastMode: true,
  usage: { inputTokens: 52_900, outputTokens: 1_200, contextUsedTokens: 50_000, contextWindowTokens: 1_000_000 },
  limits: [{ id: "five-hour", label: "5-hour limit", usedPercent: 82, resetsAt: NOW + 4 * 3_600_000 }],
  plan: [
    { text: "Read the file", status: "completed" },
    { text: "Reply", status: "in_progress" },
  ],
  tasks: [
    { id: "bg-1", kind: "shell", description: "Ping localhost", summary: "Ping localhost", status: "running", background: true, canStop: true },
    { id: "bg-2", kind: "agent", description: "Explore the repo", status: "completed", background: true, canStop: false },
  ],
  fileChanges: [{ path: "src/calc.py", kind: "update", additions: 1, deletions: 1 }],
  steering: [{ id: "s1", text: "Also add tests.", status: "delivered" }],
};

it("summarises a running turn on one line and keeps the rest in its details", async () => {
  const onStopTask = vi.fn(async () => undefined);
  const summary = render(<AgentLiveSummary live={live} running now={NOW} />);
  expect(within(summary.container).getByText("5%")).toBeTruthy();
  expect(within(summary.container).getByText("Plan 1/2")).toBeTruthy();
  expect(within(summary.container).getByText("Reply")).toBeTruthy();
  expect(within(summary.container).queryByText("Read the file")).toBeNull();
  expect(within(summary.container).queryByText("Background work")).toBeNull();
  summary.unmount();

  const details = render(
    <AgentLiveDetails live={live} running onStopTask={onStopTask} now={NOW} />,
  ).container;
  expect(within(details).getByText("5-hour limit")).toBeTruthy();
  expect(within(details).getByText(/resets in 4 h/u)).toBeTruthy();
  expect(within(details).getByText(/Fast/u)).toBeTruthy();
  expect(within(details).getByText("Background work")).toBeTruthy();
  expect(within(details).getByText("Read the file")).toBeTruthy();
  expect(within(details).getByText(/Also add tests\./u)).toBeTruthy();
  expect(within(details).getAllByText("Ping localhost")).toHaveLength(1);

  fireEvent.click(within(details).getByRole("button", { name: "Stop Ping localhost" }));
  await waitFor(() => expect(onStopTask).toHaveBeenCalledWith("bg-1"));
  expect(within(details).queryByRole("button", { name: "Stop Explore the repo" })).toBeNull();
});

it("offers no stop buttons when the run cannot stop tasks", () => {
  render(<AgentLiveDetails live={live} running now={NOW} />);
  expect(screen.queryByRole("button", { name: /^Stop /u })).toBeNull();
});

it("labels foreground commands apart from background work", () => {
  render(
    <AgentLiveDetails
      live={{ ...live, tasks: [{ id: "c1", kind: "shell", description: "git status", status: "completed", background: false, canStop: false }] }}
      running
      now={NOW}
    />,
  );
  expect(screen.getByText("Commands & agents")).toBeTruthy();
  expect(screen.queryByText("Background work")).toBeNull();
});

it("collapses repeated finished work but keeps running work individually stoppable", () => {
  const repeated = (id: string, status: "completed" | "running") => ({
    id,
    kind: "shell" as const,
    description: "Check build",
    status,
    background: true,
    canStop: status === "running",
  });
  render(
    <AgentLiveDetails
      live={{ ...live, tasks: [repeated("a", "completed"), repeated("b", "completed"), repeated("c", "running"), repeated("d", "running")] }}
      running
      onStopTask={async () => undefined}
      now={NOW}
    />,
  );
  expect(screen.getByText("×2")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Stop Check build" })).toHaveLength(2);
});

it("keeps warnings visible without opening the details", () => {
  render(
    <AgentLiveSummary
      live={{
        ...live,
        notices: [
          {
            id: "n",
            tone: "warning",
            text: "Context is almost full.",
            timestamp: NOW,
          },
        ],
      }}
      running
      now={NOW}
    />,
  );
  expect(screen.getByText("Context is almost full.")).toBeTruthy();
});

it("shows the running plan in the status button and opens its details", () => {
  render(<AgentRunStatusButton live={live} running />);
  expect(screen.getByText("Plan 1/2")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open run details" }));
  expect(within(screen.getByRole("dialog", { name: "Run details" })).getByText("Read the file")).toBeTruthy();
});

it("hides the status button when the run has no plan or running work", () => {
  const view = render(<AgentRunStatusButton live={{ ...live, plan: [], tasks: [] }} running />);
  expect(view.container.firstChild).toBeNull();
});

const question: AgentLiveQuestion = {
  id: "q-1",
  status: "pending",
  items: [{ id: "drink", question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }], allowOther: true }],
};

it("answers a question with a chosen option", async () => {
  const onSubmit = vi.fn(async () => undefined);
  render(<AgentQuestionCard question={question} providerLabel="Copilot CLI" onSubmit={onSubmit} />);
  const send = screen.getByRole("button", { name: "Send answer" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);

  fireEvent.click(screen.getByRole("radio", { name: "Coffee" }));
  expect(send.disabled).toBe(false);
  fireEvent.click(send);
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ drink: "Coffee" }));
});

it("answers with typed text and shows the answered state", async () => {
  const onSubmit = vi.fn(async () => undefined);
  const view = render(<AgentQuestionCard question={question} providerLabel="Codex CLI" onSubmit={onSubmit} />);
  fireEvent.change(screen.getByLabelText("Other answer for: Tea or coffee?"), { target: { value: "Water" } });
  fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ drink: "Water" }));

  view.rerender(
    <AgentQuestionCard question={{ ...question, status: "answered", answers: { drink: "Water" } }} providerLabel="Codex CLI" onSubmit={onSubmit} />,
  );
  expect(screen.getByText("You answered")).toBeTruthy();
  expect(screen.getByText("Water")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
});

it("counts down to the agent deciding on its own and shows when nobody answered", () => {
  vi.useFakeTimers({ now: NOW });
  try {
    const view = render(
      <AgentQuestionCard question={{ ...question, expiresAt: NOW + 90_000 }} providerLabel="Claude CLI" onSubmit={vi.fn()} />,
    );
    expect(screen.getByText("The agent decides on its own in 1:30.")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(screen.getByText("The agent decides on its own in 0:59.")).toBeTruthy();

    view.rerender(
      <AgentQuestionCard question={{ ...question, status: "expired", expiresAt: NOW + 90_000 }} providerLabel="Claude CLI" onSubmit={vi.fn()} />,
    );
    expect(screen.getByText("No answer")).toBeTruthy();
    expect(screen.getByText("The agent continued on its own.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("formats answers as one message for views that answer by sending a message", () => {
  expect(formatQuestionAnswers(question, { drink: " Tea " })).toBe("Tea");
  expect(
    formatQuestionAnswers(
      {
        ...question,
        items: [
          { id: "db", header: "Database", question: "Which DB?", options: [] },
          { id: "orm", question: "Which ORM?", options: [] },
        ],
      },
      { db: "Postgres", orm: "Prisma" },
    ),
  ).toBe("Database: Postgres\nWhich ORM?: Prisma");
});

it("starts each new question with a clean selection", () => {
  const onAnswer = vi.fn(async () => undefined);
  const base = { ...live, question };
  const view = render(<AgentLiveRunDetails live={base} running onAnswer={onAnswer} />);
  fireEvent.click(screen.getByRole("radio", { name: "Coffee" }));
  expect((screen.getByRole("button", { name: "Send answer" }) as HTMLButtonElement).disabled).toBe(false);

  view.rerender(<AgentLiveRunDetails live={{ ...base, question: { ...question, id: "q-2" } }} running onAnswer={onAnswer} />);
  expect((screen.getByRole("button", { name: "Send answer" }) as HTMLButtonElement).disabled).toBe(true);
});

it("offers to send unread steering again", () => {
  const onSendMessage = vi.fn();
  render(
    <AgentLiveSummary
      live={{
        ...live,
        steering: [
          {
            id: "s",
            text: "Use tabs.",
            status: "failed",
            error: "The turn ended first.",
          },
        ],
      }}
      running
      now={NOW}
      onResendSteer={onSendMessage}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  expect(onSendMessage).toHaveBeenCalledWith("Use tabs.");
});

it("picks or sends a follow-up suggestion", () => {
  const onPick = vi.fn();
  const onSend = vi.fn();
  const view = render(<FollowUpSuggestions suggestions={["Add tests", "Ship it"]} onPick={onPick} onSend={onSend} />);
  fireEvent.click(screen.getByRole("button", { name: "Add tests" }));
  expect(onPick).toHaveBeenCalledWith("Add tests");
  fireEvent.click(screen.getByRole("button", { name: "Send: Ship it" }));
  expect(onSend).toHaveBeenCalledWith("Ship it");

  view.rerender(<FollowUpSuggestions suggestions={[]} onPick={onPick} />);
  expect(screen.queryByRole("group", { name: "Suggested follow-ups" })).toBeNull();
});
