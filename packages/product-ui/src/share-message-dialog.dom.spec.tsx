import type { ProductSession } from "@machdoch/fleet-protocol";
import type { SessionMessagePage } from "@machdoch/fleet-protocol/session-data";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ShareMessageDialog } from "./share-message-dialog";

afterEach(cleanup);

const session = (
  id: string,
  values: Partial<ProductSession> = {},
): ProductSession => ({
  id,
  title: id,
  status: "done",
  provider: "openai",
  model: "gpt-6",
  effectiveMode: "ask",
  createdAt: 0,
  updatedAt: 0,
  tags: [],
  messageCount: 2,
  promptHistoryCount: 0,
  attachmentCount: 0,
  canRename: true,
  canDelete: true,
  canArchive: true,
  canPin: true,
  canDuplicate: true,
  canBranch: true,
  ...values,
});

const message = (
  id: string,
  role: string,
  content: string,
): SessionMessagePage["messages"][number] =>
  ({
    id,
    role,
    content,
    attachments: [],
  }) as unknown as SessionMessagePage["messages"][number];

function renderDialog(messageId: string | null = null) {
  const onCommand = vi.fn().mockResolvedValue(true);
  const onClose = vi.fn();
  const messages = vi
    .fn()
    .mockResolvedValue([
      message("m-1", "user", "Plan the release"),
      message("m-2", "agent", "Release plan ready"),
      message("m-3", "user", "   "),
    ]);
  render(
    <div className="machdoch-product">
      <ShareMessageDialog
        request={{ sourceSessionId: "source", messageId }}
        sessions={[
          session("source"),
          session("Target chat", { updatedAt: 2 }),
          session("Archived chat", { archivedAt: 1 }),
          session("Quick", { specialKind: "quick-voice" }),
        ]}
        activeSessionId="Target chat"
        dataSource={{
          index: vi.fn(),
          messages,
          export: vi.fn(),
          import: vi.fn(),
        }}
        pending={false}
        onCommand={onCommand}
        onClose={onClose}
      />
    </div>,
  );
  return { onCommand, onClose, messages };
}

it("sends the latest agent reply to the chosen chat", async () => {
  const { onCommand, onClose, messages } = renderDialog();
  expect(messages).toHaveBeenCalledWith("source");
  const messageSelect = await screen.findByRole("combobox", {
    name: "Message",
  });
  await waitFor(() =>
    expect((messageSelect as HTMLSelectElement).value).toBe("m-2"),
  );
  expect(
    screen.getAllByRole("option").map((option) => option.textContent),
  ).toEqual([
    "Agent: Release plan ready",
    "You: Plan the release",
    "Choose a chat",
    "Target chat",
  ]);
  expect(
    (screen.getByRole("combobox", { name: "Chat" }) as HTMLSelectElement).value,
  ).toBe("Target chat");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onCommand).toHaveBeenCalledWith({
    kind: "share-message",
    sessionId: "source",
    messageId: "m-2",
    targetSessionId: "Target chat",
  });
});

it("keeps the dialog open when the device rejects the message", async () => {
  const { onCommand, onClose } = renderDialog("m-1");
  onCommand.mockResolvedValue(false);
  const messageSelect = await screen.findByRole("combobox", {
    name: "Message",
  });
  await waitFor(() =>
    expect((messageSelect as HTMLSelectElement).value).toBe("m-1"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The message could not be sent. Try again.",
  );
  expect(onClose).not.toHaveBeenCalled();
});
