import type { ProductSession } from "@machdoch/fleet-protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProductCommandHandler } from "./product-runtime";
import { SessionSidebar } from "./session-sidebar";
import { useSessionSidebarIndex } from "./use-session-sidebar-index";

afterEach(cleanup);

const session = (
  id: string,
  values: Partial<ProductSession> = {},
): ProductSession => ({
  id,
  title: id,
  status: "done",
  workspace: "C:/alpha",
  provider: "langdock",
  model: "gpt-5.5",
  effectiveMode: "ask",
  createdAt: 0,
  updatedAt: 0,
  tags: [],
  messageCount: 2,
  promptHistoryCount: 1,
  attachmentCount: 0,
  canRename: true,
  canDelete: true,
  canArchive: true,
  canPin: true,
  canDuplicate: true,
  canBranch: true,
  ...values,
});

function Sidebar({
  sessions,
  activeSessionId,
  onCommand = vi.fn().mockResolvedValue(true),
}: {
  sessions: ProductSession[];
  activeSessionId?: string | undefined;
  onCommand?: ProductCommandHandler;
}) {
  const index = useSessionSidebarIndex(undefined, sessions, undefined);
  return (
    <SessionSidebar
      index={index}
      sessions={sessions}
      activeSessionId={activeSessionId}
      workspace={undefined}
      pending={false}
      onCommand={onCommand}
    />
  );
}

const renderSessions = (sessions: ProductSession[], activeSessionId?: string) =>
  render(<Sidebar sessions={sessions} activeSessionId={activeSessionId} />);

it("keeps chats with equivalent Windows paths visible when selecting a workspace", () => {
  renderSessions([
    session("Quick Chat", {
      specialKind: "quick-voice",
      workspace: "C:/quick",
    }),
    session("Plain path", { workspace: "C:\\alpha" }),
    session("Extended path", { workspace: "\\\\?\\C:\\alpha" }),
    session("Other drive", { workspace: "D:\\alpha" }),
    session("Nested workspace", { workspace: "C:\\alpha\\nested" }),
  ]);

  fireEvent.click(
    screen.getByRole("button", { name: "Workspace filter: All workspaces" }),
  );
  const alphaOptions = screen.getAllByRole("checkbox", { name: /^alpha/u });
  expect(alphaOptions).toHaveLength(2);
  fireEvent.click(alphaOptions.find((option) => option.title === "C:\\alpha")!);

  expect(screen.getByText("Quick Chat")).toBeTruthy();
  expect(screen.getByText("Plain path")).toBeTruthy();
  expect(screen.getByText("Extended path")).toBeTruthy();
  expect(screen.queryByText("Other drive")).toBeNull();
  expect(screen.queryByText("Nested workspace")).toBeNull();
});

it("combines workspace and every selected tag while keeping Quick Chat visible", () => {
  renderSessions([
    session("Quick Chat", { specialKind: "quick-voice" }),
    session("Matching", { tags: ["UI", "Urgent"] }),
    session("One tag", { tags: ["UI"] }),
    session("Other workspace", {
      workspace: "C:/beta",
      tags: ["UI", "Urgent"],
    }),
  ]);
  fireEvent.click(
    screen.getByRole("button", { name: "Workspace filter: All workspaces" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /^alpha/u }));
  fireEvent.click(screen.getByRole("button", { name: "Tag: UI" }));
  fireEvent.click(screen.getByRole("button", { name: "Tag: Urgent" }));
  expect(screen.getByText("Matching")).toBeTruthy();
  expect(screen.getByText("Quick Chat")).toBeTruthy();
  expect(screen.queryByText("One tag")).toBeNull();
  expect(screen.queryByText("Other workspace")).toBeNull();
});

it("keeps native group order and a single divider while ranking search matches within each group", () => {
  const view = renderSessions([
    session("Normal", { title: "Alpha normal" }),
    session("Pinned", { title: "Alpha pinned", pinnedAt: 0 }),
    session("Quick Chat", { specialKind: "quick-voice" }),
  ]);
  fireEvent.change(screen.getByRole("textbox", { name: "Search sessions" }), {
    target: { value: "alpha" },
  });
  const rows = [...view.container.querySelectorAll(".m-product-session-item")];
  expect(
    rows.map(
      (row) => row.querySelector(".m-product-session-title")?.textContent,
    ),
  ).toEqual(["Quick Chat", "Alpha pinned", "Alpha normal"]);
  expect(
    rows.filter((row) => row.getAttribute("data-unpinned-divider") === "true"),
  ).toHaveLength(1);
});

it("excludes the selected workspaces when the filter is inverted", () => {
  renderSessions([
    session("Alpha chat", { workspace: "C:/alpha" }),
    session("Beta chat", { workspace: "C:/beta" }),
    session("Gamma chat", { workspace: "C:/gamma" }),
  ]);
  fireEvent.click(
    screen.getByRole("button", { name: "Workspace filter: All workspaces" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Not includes" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^beta/u }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^gamma/u }));
  expect(
    screen.getByRole("button", {
      name: "Workspace filter: All except 2 workspaces",
    }),
  ).toBeTruthy();
  expect(screen.getByText("Alpha chat")).toBeTruthy();
  expect(screen.queryByText("Beta chat")).toBeNull();
  expect(screen.queryByText("Gamma chat")).toBeNull();
});

it("filters authoritative unread state and combines it with other selected statuses", () => {
  const view = renderSessions([
    session("Read", { unread: false }),
    session("Unread", { unread: true }),
    session("Failed", { status: "failed", unread: false }),
  ]);
  const titles = () =>
    [...view.container.querySelectorAll(".m-product-session-title")].map(
      (title) => title.textContent,
    );
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Session status: Any status" }),
    { key: "Enter" },
  );
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Unread" }));
  expect(titles()).toEqual(["Unread"]);
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Failed" }));
  expect(titles()).toEqual(expect.arrayContaining(["Unread", "Failed"]));
  expect(titles()).not.toContain("Read");
  expect(
    screen.getByRole("button", {
      name: "Session status: 2 statuses",
      hidden: true,
    }),
  ).toBeTruthy();
});

it("highlights finished chats with an unread reply unless they are open or archived", () => {
  const view = renderSessions(
    [
      session("Unread", { unread: true }),
      session("Read", { unread: false }),
      session("Open", { unread: true }),
      session("Archived", { unread: true, archivedAt: 1 }),
    ],
    "Open",
  );

  const highlighted = [
    ...view.container.querySelectorAll(
      '.m-product-session-item[data-unread="true"]',
    ),
  ];

  expect(
    highlighted.map(
      (row) => row.querySelector(".m-product-session-title")?.textContent,
    ),
  ).toEqual(["Unread"]);
  expect(highlighted[0]?.textContent).toContain("New reply ready");
  expect(screen.getAllByText("New reply ready")).toHaveLength(1);
});

it("marks chats that wait for an answer", () => {
  renderSessions([
    session("Waiting chat", { needsInput: true, unread: true }),
    session("Done chat"),
  ]);
  expect(screen.getAllByText("Needs input")).toHaveLength(1);
  expect(screen.queryByText("New reply ready")).toBeNull();
});

it("copies the chat title and session ID", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  renderSessions([session("chat-1", { title: "Release notes" })]);
  const trigger = screen.getByRole("button", {
    name: "Session actions for Release notes",
  });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Copy title" }));
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Copy session ID" }),
  );
  expect(writeText.mock.calls).toEqual([["Release notes"], ["chat-1"]]);
  vi.unstubAllGlobals();
});

it("offers Send to chat for chats with messages", async () => {
  const onShareSession = vi.fn();
  const sessions = [
    session("chat-1", { title: "Release notes" }),
    session("chat-2", { title: "Empty chat", messageCount: 0 }),
  ];
  function ShareSidebar() {
    const index = useSessionSidebarIndex(undefined, sessions, undefined);
    return (
      <SessionSidebar
        index={index}
        sessions={sessions}
        activeSessionId={undefined}
        workspace={undefined}
        pending={false}
        onCommand={vi.fn().mockResolvedValue(true)}
        onShareSession={onShareSession}
      />
    );
  }
  render(<ShareSidebar />);
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Session actions for Empty chat" }),
    { key: "Enter" },
  );
  await screen.findByRole("menuitem", { name: "Copy title" });
  expect(screen.queryByRole("menuitem", { name: "Send to chat…" })).toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Session actions for Release notes" }),
    { key: "Enter" },
  );
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Send to chat…" }),
  );
  expect(onShareSession).toHaveBeenCalledWith("chat-1");
});

it.each([
  ["Reset Time", "reset-session-time"],
  ["Move To Top", "move-session-to-top"],
  ["Duplicate", "duplicate-session"],
  ["Archive", "archive-session"],
])("offers %s in the chat menu", async (label, kind) => {
  const onCommand = vi.fn().mockResolvedValue(true);
  render(
    <Sidebar
      sessions={[
        session("chat-1", {
          canResetTime: true,
          canMoveToTop: true,
        }),
      ]}
      activeSessionId="chat-1"
      onCommand={onCommand}
    />,
  );
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Session actions for chat-1" }),
    { key: "Enter" },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: label }));
  expect(onCommand).toHaveBeenCalledWith({ kind, sessionId: "chat-1" });
});
