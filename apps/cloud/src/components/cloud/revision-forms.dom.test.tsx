// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ExecutionProfile } from "@machdoch/fleet-protocol/cloud-execution";
import { automationInputSchema } from "@/lib/cloud-automation-contract";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import {
  loopConfigSchema,
  type CloudLoop,
  type LoopLesson,
  type LoopTrial,
} from "@/lib/cloud-loop-contract";
import type { RevisionRecord } from "@/lib/cloud-revision-contract";
import { AutomationEditor } from "./automation-editor";
import { ExecutionProfileForm } from "./execution-profile-form";
import { LoopConfigForm } from "./loop-config-form";
import { LoopLessons } from "./loop-lessons";
import { LoopTrials } from "./loop-trials";
import type { AutomationOptions } from "./use-automation-options";

const { send, request, patch } = vi.hoisted(() => ({
  send: vi.fn(async () => ({})),
  request: vi.fn(),
  patch: vi.fn(async () => ({
    data: { id: "automation-1", webhookUrl: null },
    response: { ok: true, status: 200 },
  })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("./api-client", async (original) => ({
  ...(await original<typeof import("./api-client")>()),
  createCommandSender: () => send,
  cloudRequest: request,
}));
vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  api: { PATCH: patch },
}));

afterEach(() => {
  cleanup();
  send.mockClear();
  patch.mockClear();
  request.mockReset();
});

const teamId = "6f1d1c58-6a43-4d71-9d6c-0d4a3c2b1e01";
const projectId = "6f1d1c58-6a43-4d71-9d6c-0d4a3c2b1e02";

const options: AutomationOptions = {
  automations: [],
  clients: [],
  documents: [],
  labels: [],
  models: [],
  profiles: [],
  products: [],
  repositories: [],
  loaded: true,
  error: "",
};

const loop = {
  id: "loop-1",
  teamId,
  revision: 4,
  config: loopConfigSchema.parse({ executor: {}, guardrails: {} }),
} as unknown as CloudLoop;

const workspace = {
  actor: { id: "user-1", role: "owner", owner: true, permissions: [] },
  teams: [{ id: teamId, key: "TM", name: "Team", estimateScale: [] }],
  gitProviders: [],
  workflows: [{ teamId, statuses: [] }],
  projects: [{ id: projectId, name: "Project" }],
  members: [],
  labels: [],
  cycles: [],
  milestones: [],
} as unknown as CloudWorkspace;

const changeFields = () => ({
  reason: screen.queryByLabelText("Reason for change"),
  effect: screen.queryByLabelText("Expected effect"),
});

it("asks for a change reason only after the loop configuration is edited and sends it", async () => {
  render(<LoopConfigForm loop={loop} options={options} editable />);
  expect(changeFields().reason).toBeNull();

  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Triage new issues" },
  });
  fireEvent.change(changeFields().reason!, {
    target: { value: "Runs missed context" },
  });
  fireEvent.change(changeFields().effect!, {
    target: { value: "Fewer retries" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(
    "loops/loop-1/config",
    expect.objectContaining({
      revision: 4,
      config: expect.objectContaining({ description: "Triage new issues" }),
      change: {
        reason: "Runs missed context",
        expectedEffect: "Fewer retries",
      },
    }),
    "PUT",
  );
});

it("never shows change fields on a read-only loop configuration", () => {
  render(<LoopConfigForm loop={loop} options={options} editable={false} />);
  expect(changeFields().reason).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("sends the change reason when an existing automation is edited", async () => {
  const initial = automationInputSchema.parse({
    name: "Loop",
    teamId,
    trigger: { kind: "manual" },
    actions: [{ kind: "comment", body: "Checked" }],
  });
  render(
    <AutomationEditor
      workspace={workspace}
      options={options}
      initial={initial}
      automation={{ id: "automation-1", revision: 7 } as never}
      onClose={() => {}}
      onSaved={async () => {}}
    />,
  );
  expect(changeFields().reason).toBeNull();
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Loop v2" },
  });
  fireEvent.change(changeFields().reason!, {
    target: { value: "Clearer name" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
  expect(patch).toHaveBeenCalledWith("/automations/{automationId}", {
    params: { path: { automationId: "automation-1" } },
    headers: { "If-Match": '"r7"' },
    body: {
      name: "Loop v2",
      trigger: initial.trigger,
      conditions: initial.conditions,
      actions: initial.actions,
      dailyLimit: initial.dailyLimit,
      change: { reason: "Clearer name", expectedEffect: "" },
    },
  });
});

it("does not ask for a change reason when creating an automation", () => {
  render(
    <AutomationEditor
      workspace={workspace}
      options={options}
      initial={automationInputSchema.parse({
        name: "New",
        teamId,
        trigger: { kind: "manual" },
        actions: [{ kind: "comment", body: "Hi" }],
      })}
      onClose={() => {}}
      onSaved={async () => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Renamed" },
  });
  expect(changeFields().reason).toBeNull();
});

const lessons: LoopLesson[] = [
  {
    id: "lesson-1",
    title: "Pin versions",
    version: 2,
    retired: false,
    retiredReason: "",
    versions: [
      {
        version: 2,
        content: "Pin tool versions.",
        reason: "",
        createdAt: "2026-11-27T10:00:00.000Z",
        attempts: [],
      },
    ],
  },
];

it("adds, edits and retires lessons with the expected requests", async () => {
  render(<LoopLessons loopId="loop-1" lessons={lessons} editable />);

  fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Check logs" },
  });
  fireEvent.change(screen.getByLabelText("Lesson"), {
    target: { value: "Read the failing step first." },
  });
  fireEvent.change(screen.getByLabelText("Reason"), {
    target: { value: "Runs 2 and 3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith("loops/loop-1/lessons", {
      version: null,
      title: "Check logs",
      content: "Read the failing step first.",
      reason: "Runs 2 and 3",
    }),
  );
  await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Edit Pin versions" }));
  expect(screen.getByLabelText("Title")).toHaveProperty("readOnly", true);
  expect(screen.getByLabelText("Lesson")).toHaveProperty(
    "value",
    "Pin tool versions.",
  );
  fireEvent.change(screen.getByLabelText("Lesson"), {
    target: { value: "Pin tool versions in setup." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(send).toHaveBeenLastCalledWith("loops/loop-1/lessons", {
      version: 2,
      title: "Pin versions",
      content: "Pin tool versions in setup.",
      reason: "",
    }),
  );
  await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Retire Pin versions" }));
  await waitFor(() =>
    expect(send).toHaveBeenLastCalledWith(
      "loops/loop-1/lessons/lesson-1/retire",
      { version: 2, retired: true },
    ),
  );
});

const profile = {
  id: "profile-1",
  teamId,
  projectId,
  revision: 3,
  enabled: true,
  name: "Sandbox",
  target: "client",
  agent: "codex-cli",
  repository: "https://github.com/example/project",
  autopilot: false,
  maxDurationSeconds: 3600,
  maxTokens: 1_000_000,
  requiredChecks: [],
} as ExecutionProfile;

const profileRevisions: RevisionRecord[] = [
  {
    revision: 3,
    createdAt: "2026-11-27T10:00:00.000Z",
    reason: "Moved to client",
    expectedEffect: "Faster checkouts",
    executorChanged: true,
    successDropped: true,
    runs: 4,
    succeededRuns: 1,
    finishedRuns: 4,
  },
];

it("shows profile revisions and sends the change reason when a profile is saved", async () => {
  request.mockImplementation(async (path: string) => {
    if (path === "execution-repositories")
      return {
        repositories: [
          {
            url: profile.repository,
            fullName: "example/project",
            provider: "github",
            defaultBranch: "main",
            private: false,
          },
        ],
      };
    if (path === "execution-profiles/profile-1/revisions")
      return { revisions: profileRevisions };
    return { checks: [] };
  });
  render(
    <ExecutionProfileForm
      open
      profile={profile}
      workspace={workspace}
      providers={[]}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  expect(await screen.findByText("Moved to client")).toBeTruthy();
  expect(screen.getByText("1 of 4 succeeded")).toBeTruthy();
  expect(screen.getByText("Fewer successes")).toBeTruthy();
  expect(request).toHaveBeenCalledWith(
    "execution-profiles/profile-1/revisions",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );

  fireEvent.change(changeFields().reason!, {
    target: { value: "Longer limit" },
  });
  fireEvent.change(changeFields().effect!, {
    target: { value: "No timeouts" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(
    "execution-profiles/profile-1",
    expect.objectContaining({
      revision: 3,
      change: { reason: "Longer limit", expectedEffect: "No timeouts" },
    }),
    "PATCH",
  );
});

it("does not ask for a change reason when setting up a new profile", async () => {
  request.mockResolvedValue({ repositories: [] });
  render(
    <ExecutionProfileForm
      open
      profile={null}
      projectId={projectId}
      workspace={workspace}
      providers={[]}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(changeFields().reason).toBeNull();
  expect(request).not.toHaveBeenCalledWith(
    expect.stringContaining("/revisions"),
    expect.anything(),
  );
});

it("starts a trial instead of saving when the owner tries the change first", async () => {
  const initial = automationInputSchema.parse({
    name: "Loop",
    teamId,
    trigger: { kind: "manual" },
    actions: [{ kind: "comment", body: "Checked" }],
  });
  const onSaved = vi.fn(async () => {});
  render(
    <AutomationEditor
      workspace={workspace}
      options={options}
      initial={initial}
      automation={
        { id: "automation-1", revision: 7, ownerId: "user-1" } as never
      }
      onClose={() => {}}
      onSaved={onSaved}
    />,
  );
  expect(screen.queryByLabelText("Try on earlier runs first")).toBeNull();
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Loop v2" },
  });
  fireEvent.click(screen.getByLabelText("Try on earlier runs first"));
  const submit = screen.getByRole("button", { name: "Start trial" });
  expect(submit).toHaveProperty("disabled", true);
  fireEvent.change(changeFields().reason!, {
    target: { value: "Clearer name" },
  });
  expect(submit).toHaveProperty("disabled", false);
  fireEvent.click(submit);
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith("loops/automation-1/trials", {
    revision: 7,
    automation: { ...initial, name: "Loop v2" },
    reason: "Clearer name",
    expectedEffect: "",
  });
});

it("offers trials only to the automation owner", () => {
  render(
    <AutomationEditor
      workspace={workspace}
      options={options}
      initial={automationInputSchema.parse({
        name: "Loop",
        teamId,
        trigger: { kind: "manual" },
        actions: [{ kind: "comment", body: "Checked" }],
      })}
      automation={
        { id: "automation-1", revision: 7, ownerId: "user-2" } as never
      }
      onClose={() => {}}
      onSaved={async () => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Loop v2" },
  });
  expect(screen.queryByLabelText("Try on earlier runs first")).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
});

const trial = (overrides: Partial<LoopTrial> = {}): LoopTrial => ({
  id: "trial-1",
  state: "running",
  publishedRevision: null,
  reason: "Run 1 missed context",
  expectedEffect: "Runs explain the issue",
  changes: ["Actions"],
  createdAt: "2026-11-27T10:00:00.000Z",
  createdByName: "Owner",
  decidedByName: null,
  runs: [
    {
      runId: "run-1",
      heldOutRunId: "held-1",
      issueIdentifier: "TM-1",
      before: "failed",
      after: "succeeded",
      heldSteps: 1,
    },
  ],
  ...overrides,
});

it("compares trial runs and publishes only finished trials after confirmation", async () => {
  const { rerender } = render(
    <LoopTrials
      loopId="loop-1"
      trials={[
        trial({
          runs: [{ ...trial().runs[0]!, after: "pending" }],
        }),
      ]}
      editable
    />,
  );
  expect(screen.getByRole("button", { name: "Publish" })).toHaveProperty(
    "disabled",
    true,
  );
  rerender(<LoopTrials loopId="loop-1" trials={[trial()]} editable />);
  const row = screen.getByRole("link", { name: "TM-1" }).closest("tr")!;
  expect(row.textContent).toBe("TM-1FailedSucceeded1");
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Publish",
    }),
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith("loops/loop-1/trials/trial-1/decision", {
      publish: true,
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() =>
    expect(send).toHaveBeenLastCalledWith(
      "loops/loop-1/trials/trial-1/decision",
      { publish: false },
    ),
  );
});

it("shows decided trials without actions and hides the section when empty", () => {
  const { container, rerender } = render(
    <LoopTrials loopId="loop-1" trials={[]} editable />,
  );
  expect(container.textContent).toBe("");
  rerender(
    <LoopTrials
      loopId="loop-1"
      trials={[trial({ state: "published", publishedRevision: 5 })]}
      editable
    />,
  );
  expect(screen.getByText("Published as #5")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  rerender(<LoopTrials loopId="loop-1" trials={[trial()]} editable={false} />);
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});
