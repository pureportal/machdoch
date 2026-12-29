// @vitest-environment jsdom

import {
  productSnapshotVersion,
  type ProductSnapshot,
} from "@machdoch/fleet-protocol";
import {
  RemoteProductApp,
  type ProductRuntime,
  type RemoteComposerProps,
} from "@machdoch/product-ui";
import { RemoteComposer } from "@machdoch/client-ui/composer/remote-composer";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const snapshot: ProductSnapshot = {
  enabled: true,
  serverTime: 1,
  eventId: 1,
  sessions: [],
  commands: [],
  shell: {
    version: productSnapshotVersion,
    capturedAt: 1,
    activeSessionId: "session-1",
    sessions: [
      {
        id: "session-1",
        title: "Architecture review",
        status: "ready",
        provider: "openai",
        model: "gpt-5.6",
        mode: "machdoch",
        effectiveMode: "machdoch",
        reasoning: "high",
        effectiveReasoning: "high",
        createdAt: 1,
        updatedAt: 1,
        tags: [],
        messageCount: 0,
        promptHistoryCount: 0,
        attachmentCount: 0,
        canRename: true,
        canDelete: true,
        canArchive: true,
        canPin: true,
        canDuplicate: true,
        canBranch: true,
      },
    ],
    workspaces: [],
    visibleMessages: [],
    composer: {
      sessionId: "session-1",
      draft: "",
      provider: "openai",
      providerLabel: "OpenAI",
      model: "gpt-5.6",
      modelLabel: "GPT-5.6",
      modelCatalogLoading: false,
      modelCatalog: [],
      mode: "machdoch",
      defaultMode: "machdoch",
      reasoning: "high",
      defaultReasoning: "high",
      reasoningOptions: ["default", "high"],
      promptEnhancementMode: "off",
      interviewEnabled: false,
      interviewAvailable: false,
      workspaceLabel: "Not Set",
      canSend: true,
      isExecuting: false,
      sessionMemoryEnabled: true,
      sessionMemory: [
        {
          id: "memory-1",
          content: "Package manager: pnpm",
          createdAt: Date.UTC(2026, 7, 31, 14, 30),
          sourceSession: {
            id: "session-1",
            title: "Architecture review",
          },
        },
      ],
      globalMemoryAvailable: false,
      globalMemoryEnabled: false,
      uiControlAvailable: false,
      uiControlEnabled: false,
      uiControlDescription: "",
      attachments: [],
      chooserProviders: ["openai"],
      matchedContextPackIds: [],
    },
    contextPacks: [],
    promptHistory: [],
  },
};

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    }),
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn((media: string) => ({
      media,
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.unstubAllGlobals();
});

describe("Fleet session memory", () => {
  it("opens memory from the chat toggle and dispatches forget", async () => {
    const execute = vi.fn().mockResolvedValue({
      commandId: "command-1",
      duplicate: false,
    });
    const runtime: ProductRuntime = {
      getSnapshot: vi.fn().mockResolvedValue(snapshot),
      execute,
    };

    render(
      createElement(RemoteProductApp, {
        instanceName: "Desktop",
        sessionFilterStorageKey: "machdoch.session-filters.test",
        runtime,
        SessionHeader: () => null,
        Conversation: () => null,
        Composer: (props: RemoteComposerProps) =>
          createElement(RemoteComposer, {
            renderContextPackPicker: () => null,
            ...props,
            attachments: {
              select: vi.fn().mockResolvedValue(undefined),
              upload: vi.fn().mockResolvedValue(undefined),
              open: vi.fn(),
            },
          }),
      }),
    );

    fireEvent.contextMenu(
      await screen.findByRole("button", { name: "Session memory" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Session memory" });
    expect(within(dialog).getByText("Package manager: pnpm")).toBeTruthy();
    expect(within(dialog).getByText("Architecture review")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Forget" }));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "forget-session-memory",
          sessionId: "session-1",
          memoryId: "memory-1",
        }),
        expect.any(AbortSignal),
      ),
    );
  });
});
