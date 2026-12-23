import { expect, test } from "@playwright/test";
import type {
  BoardView,
  IssueCardView,
  RunProgressView,
} from "../src/server/pureportal/view-tools";
import {
  expectAccessible,
  expectFitsHeight,
  expectFitsWidth,
  expectTouchTargets,
  openView,
} from "./mcp-view-host";

const ORIGIN = "https://cloud.example.test";
const ISSUE_ID = "0b6f1c4e-8f0a-4c55-9d3e-2a1b7c9e5f10";
const RUN_ID = "5d2c8a91-3b7e-4f60-a1c4-9e8d7b6a5f43";
const TEAM_ID = "9a7b6c5d-4e3f-4a2b-8c1d-0e9f8a7b6c5d";

const issue: IssueCardView = {
  id: ISSUE_ID,
  identifier: "PLAT-12",
  title: "Ship search filters",
  webUrl: `${ORIGIN}/open/issue/${ISSUE_ID}`,
  statusName: "In Progress",
  state: "active",
  priority: "high",
  dueOn: "2026-12-31",
  latestRun: { id: RUN_ID, state: "running" },
};

const run: RunProgressView = {
  id: RUN_ID,
  title: "Ship search filters",
  webUrl: `${ORIGIN}/open/task/${RUN_ID}`,
  issueIdentifier: "PLAT-12",
  state: "running",
  active: true,
  stage: 2,
  cancelRequested: false,
  createdAt: "2026-12-22T09:00:00.000Z",
  deadlineAt: "2026-12-22T10:00:00.000Z",
  activity: "Running the test suite",
  delivery: null,
};

function card(number: number, title: string) {
  const id = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  return {
    id,
    identifier: `PLAT-${number}`,
    title,
    webUrl: `${ORIGIN}/open/issue/${id}`,
    priority: "normal" as const,
    dueOn: null,
    aiAssigned: number === 3,
  };
}

function column(
  number: number,
  name: string,
  category: BoardView["columns"][number]["category"],
  issues: BoardView["columns"][number]["issues"],
) {
  return {
    statusId: `10000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
    revision: 1,
    name,
    category,
    issues,
  };
}

const board: BoardView = {
  teamId: TEAM_ID,
  teamName: "Platform",
  webUrl: `${ORIGIN}/open/team/${TEAM_ID}`,
  columns: [
    column(1, "Backlog", "backlog", [card(1, "Write the release notes")]),
    column(2, "Todo", "ready", [card(3, "Add saved searches")]),
    column(3, "In Progress", "active", [card(2, "Fix sign-in on Safari")]),
    column(4, "Done", "complete", [card(4, "Rename projects")]),
  ],
  truncated: false,
};

test("issue card shows the issue and marks it done from the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const host = await openView(page, {
    view: "issue-card",
    input: { issueId: "PLAT-12" },
    result: issue,
    deferResult: true,
    tools: {
      show_issue: () => ({ ...issue, state: "complete", statusName: "Done" }),
      run_write_operation: () => ({ operation: "update_issue", result: {} }),
    },
  });
  const { frame } = host;
  await expect(frame.locator('[aria-busy="true"]')).toBeVisible();
  await host.sendResult();

  await expect(frame.getByRole("heading")).toHaveText(
    "PLAT-12 Ship search filters",
  );
  for (const text of ["In Progress", "High", "Dec 31, 2026", "Running"])
    await expect(frame.getByText(text, { exact: true })).toBeVisible();
  await expectFitsWidth(frame);
  await expectFitsHeight(frame);
  await expectTouchTargets(frame);
  await expectAccessible(frame);

  await frame.getByRole("button", { name: "Mark done" }).focus();
  await page.keyboard.press("Enter");
  await expect(frame.getByText("Done", { exact: true })).toBeVisible();
  await expect(frame.getByRole("button", { name: "Mark done" })).toHaveCount(0);
  expect(host.calls).toEqual([
    {
      name: "run_write_operation",
      arguments: {
        operation: "update_issue",
        input: { issueId: ISSUE_ID, statusCategory: "complete" },
      },
    },
    { name: "show_issue", arguments: { issueId: ISSUE_ID } },
  ]);
  await expect
    .poll(() => host.modelContext)
    .toEqual(["The user moved PLAT-12 to Done."]);

  await host.setContext({ theme: "dark" });
  await expectAccessible(frame);
  await frame.getByRole("button", { name: "Open in machdoch.cloud" }).click();
  await expect.poll(() => host.links).toEqual([issue.webUrl]);
});

test("task progress follows the task until it finishes", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const updates: RunProgressView[] = [
    { ...run, state: "validating", stage: 3, activity: "Checking the change" },
    {
      ...run,
      state: "succeeded",
      stage: 5,
      active: false,
      activity: "Opened pull request #41",
      delivery: { state: "open", pullRequestNumber: 41 },
    },
  ];
  const host = await openView(page, {
    view: "run-progress",
    input: { runId: RUN_ID },
    result: run,
    theme: "dark",
    tools: { show_run: () => updates.shift() ?? updates.at(-1) },
  });
  const { frame } = host;
  const progress = frame.getByRole("progressbar", { name: "Stage" });
  await expect(progress).toHaveAttribute("aria-valuenow", "2");
  await expect(frame.getByText("Running · 3/5")).toBeVisible();
  await expectFitsWidth(frame);
  await expectFitsHeight(frame);
  await expectTouchTargets(frame);
  await expectAccessible(frame);

  await expect(progress).toHaveAttribute("aria-valuenow", "5", {
    timeout: 15_000,
  });
  await expect(frame.getByText("Succeeded", { exact: true })).toBeVisible();
  await expect(frame.getByText("#41 · Open")).toBeVisible();
  await expect(frame.getByRole("button", { name: "Cancel task" })).toHaveCount(
    0,
  );
  expect(host.calls.map((call) => call.arguments)).toEqual([
    { runId: RUN_ID },
    { runId: RUN_ID },
  ]);
  await expect
    .poll(() => host.modelContext.at(-1))
    .toBe("Agent task for PLAT-12 changed to Succeeded.");
  await expectAccessible(frame);
});

test("task progress cancels a running task", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const host = await openView(page, {
    view: "run-progress",
    input: { runId: RUN_ID },
    result: run,
    tools: {
      run_write_operation: () => ({ operation: "cancel_run", result: {} }),
      show_run: () => ({
        ...run,
        state: "canceled",
        stage: null,
        active: false,
      }),
    },
  });
  const { frame } = host;
  await frame.getByRole("button", { name: "Cancel task" }).click();
  await expect(frame.getByText("Canceled", { exact: true })).toBeVisible();
  await expect(frame.getByRole("progressbar")).toHaveCount(0);
  expect(host.calls[0]).toEqual({
    name: "run_write_operation",
    arguments: { operation: "cancel_run", input: { runId: RUN_ID } },
  });
});

test("board summarizes inline and moves issues in fullscreen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const host = await openView(page, {
    view: "board",
    input: { teamId: TEAM_ID },
    result: board,
    displayModes: ["inline", "fullscreen"],
    tools: {
      run_write_operation: () => ({ operation: "update_issue", result: {} }),
      show_board: () => ({
        ...board,
        columns: board.columns.map((entry) =>
          entry.category === "ready"
            ? { ...entry, issues: [] }
            : entry.category === "active"
              ? {
                  ...entry,
                  issues: [card(3, "Add saved searches"), ...entry.issues],
                }
              : entry,
        ),
      }),
    },
  });
  const { frame } = host;
  await expect(frame.getByRole("heading")).toHaveText("Platform");
  for (const group of ["To do", "In progress", "Blocked", "In review", "Done"])
    await expect(frame.getByText(group, { exact: true })).toBeVisible();
  await expect(frame.getByRole("region")).toHaveCount(0);
  await expectFitsWidth(frame);
  await expectFitsHeight(frame);
  await expectTouchTargets(frame);
  await expectAccessible(frame);

  await frame.getByRole("button", { name: "Expand" }).click();
  const inProgress = frame.getByRole("region", { name: "In Progress" });
  await expect(inProgress).toBeVisible();
  await expectFitsWidth(frame);
  await expectTouchTargets(frame);

  await frame
    .getByRole("button", { name: "PLAT-3 Add saved searches" })
    .click();
  await expect
    .poll(() => host.modelContext.at(-1))
    .toBe(
      "The user selected PLAT-3 Add saved searches (Todo) on the Platform board.",
    );
  await frame
    .getByRole("button", { name: "Move PLAT-3 to In Progress" })
    .click();
  await expect(inProgress.getByText("PLAT-3")).toBeVisible();
  expect(host.calls).toEqual([
    {
      name: "run_write_operation",
      arguments: {
        operation: "update_issue",
        input: {
          issueId: card(3, "").id,
          status: { id: board.columns[2]!.statusId, revision: 1 },
        },
      },
    },
    { name: "show_board", arguments: { teamId: TEAM_ID } },
  ]);
  await expect
    .poll(() => host.modelContext.at(-1))
    .toBe("The user moved PLAT-3 to In Progress on the Platform board.");

  await page.setViewportSize({ width: 1024, height: 768 });
  await expectAccessible(frame);
  await host.setContext({ theme: "dark" });
  await expectAccessible(frame);
});
