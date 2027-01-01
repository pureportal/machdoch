import type {
  ProductGoal,
  ProductSession,
  ProductShell,
} from "@machdoch/fleet-protocol";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteComposer as Composer } from "./remote-composer";
import type { ProductCommandHandler } from "@machdoch/product-ui";
import { createComposerDraftStore } from "@machdoch/product-ui/composer-controls";

function composer(
  sessionId: string,
  draft = "",
): NonNullable<ProductShell["composer"]> {
  return {
    sessionId,
    draft,
    provider: "openai",
    providerLabel: "OpenAI",
    model: "model",
    modelLabel: "Model",
    modelCatalogLoading: false,
    modelCatalog: [],
    mode: "machdoch",
    defaultMode: "machdoch",
    availableParallelAgentModes: ["disabled", "read-only", "machdoch"],
    reasoning: "default",
    defaultReasoning: "default",
    reasoningOptions: ["default"],
    promptEnhancementMode: "off",
    interviewEnabled: false,
    interviewAvailable: true,
    workspaceLabel: "Workspace",
    canSend: true,
    isExecuting: false,
    sessionMemoryEnabled: false,
    sessionMemory: [],
    globalMemoryAvailable: false,
    globalMemoryEnabled: false,
    uiControlAvailable: false,
    uiControlEnabled: false,
    uiControlDescription: "",
    attachments: [],
    chooserProviders: [],
    matchedContextPackIds: [],
  };
}

function session(id: string): ProductSession {
  return {
    id,
    title: id,
    status: "idle",
    provider: "openai",
    model: "model",
    effectiveMode: "machdoch",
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
  };
}

function deferred() {
  let resolve!: (value: boolean) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<boolean>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  await act(async () => {});
};
const input = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Task composer" });
const type = (value: string) =>
  fireEvent.change(input(), { target: { value } });
const send = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await flush();
};

function harness(
  onCommand: ProductCommandHandler = vi.fn().mockResolvedValue(true),
  initial = "",
  options: {
    pending?: boolean;
    voice?: ProductShell["voice"];
    canSend?: boolean;
    runningTaskId?: string;
    canCancel?: boolean;
    goal?: ProductGoal;
    availableParallelAgentModes?: NonNullable<
      ProductShell["composer"]
    >["availableParallelAgentModes"];
    adaptiveController?: NonNullable<
      ProductShell["composer"]
    >["adaptiveController"];
    composer?: Partial<NonNullable<ProductShell["composer"]>>;
    specialKind?: ProductSession["specialKind"];
  } = {},
) {
  const drafts = createComposerDraftStore();
  const element = (
    id: string,
    draft: string,
    pending = options.pending ?? false,
  ) => (
    <Composer
      renderContextPackPicker={() => null}
      attachments={{ select: vi.fn(), upload: vi.fn(), open: vi.fn() }}
      drafts={drafts}
      canCancel={options.canCancel ?? false}
      composer={{
        ...composer(id, draft),
        adaptiveController: options.adaptiveController,
        canSend: options.canSend ?? true,
        ...(options.goal ? { goal: options.goal } : {}),
        ...(options.availableParallelAgentModes
          ? { availableParallelAgentModes: options.availableParallelAgentModes }
          : {}),
        ...options.composer,
      }}
      session={{
        ...session(id),
        ...(options.specialKind ? { specialKind: options.specialKind } : {}),
        ...(options.runningTaskId
          ? { runningTaskId: options.runningTaskId }
          : {}),
      }}
      contextPacks={[]}
      workspaces={[]}
      webSearchAvailable={false}
      voice={options.voice}
      pending={pending}
      onCommand={onCommand}
    />
  );
  const view = render(element("A", initial));
  return {
    hide: () => view.rerender(<div />),
    show: (id: string, draft = "", pending = options.pending ?? false) =>
      view.rerender(element(id, draft, pending)),
    onCommand,
  };
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("composer status bar", () => {
  it("keeps the running actions and queue outside the scrolling content", () => {
    harness(vi.fn(), "", {
      runningTaskId: "task",
      composer: {
        isExecuting: true,
        queuedMessages: [
          {
            id: "queued",
            content: "Run the tests next",
            attachments: [],
            status: "queued",
            createdAt: 1,
          },
        ],
      },
    });
    const scrollingContent = input().closest(".m-composer-surface-content");
    expect(scrollingContent).not.toBeNull();
    for (const name of [
      "Steer",
      "Stop & Send",
      "Queue",
      "Open queue: 1 queued message",
      "Pause queue",
    ]) {
      expect(
        scrollingContent?.contains(screen.getByRole("button", { name })),
      ).toBe(false);
    }
  });

  it("keeps the focus in place when a running action is pressed", () => {
    harness(vi.fn(), "", {
      runningTaskId: "task",
      composer: { isExecuting: true },
    });
    const pressMovesFocus = fireEvent.mouseDown(
      screen.getByRole("button", { name: "Stop & Send" }),
    );
    expect(pressMovesFocus).toBe(false);
  });
});

describe("composer adaptive control", () => {
  it("explains the Goal restriction and restores the saved adaptive preference when Goal is deselected", () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "", {
      adaptiveController: { override: true, defaultEnabled: false },
    });
    fireEvent.click(screen.getByRole("button", { name: "Goal" }));
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Adaptive context & compute: Enabled",
      }).disabled,
    ).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Goal objective" }), {
      target: { value: "Fix auth" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Use with next message" }),
    );
    const adaptive = screen.getByRole<HTMLButtonElement>("button", {
      name: "Adaptive context & compute: Unavailable",
    });
    expect(adaptive.disabled).toBe(true);
    expect(adaptive.getAttribute("aria-description")).toBe(
      "Unavailable while using Goal.",
    );
    fireEvent.click(adaptive);
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Use with next message" }),
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Adaptive context & compute: Enabled",
      }).disabled,
    ).toBe(false);
  });

  it("keeps adaptive compute disabled while a running Goal is hidden", () => {
    harness(vi.fn(), "", {
      adaptiveController: { override: true, defaultEnabled: false },
      composer: {
        isExecuting: true,
        goal: {
          id: "goal",
          objective: "Fix auth",
          mode: "native",
          status: "active",
          turns: 1,
          tokensUsed: 10,
          elapsedMs: 1,
          reason: "",
          createdAt: 1,
          updatedAt: 1,
        },
      },
    });
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Adaptive context & compute: Unavailable",
      }).disabled,
    ).toBe(true);
  });

  it("dispatches a session override and restores the device default", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "", {
      adaptiveController: { override: null, defaultEnabled: true },
    });
    const button = screen.getByRole("button", {
      name: "Adaptive context & compute: Enabled (workspace default)",
    });
    fireEvent.click(button);
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Disabled" }),
    );
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "set-adaptive-controller",
      sessionId: "A",
      mode: "disabled",
    });
    fireEvent.click(button);
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Default (Enabled)" }),
    );
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "set-adaptive-controller",
      sessionId: "A",
      mode: "default",
    });
  });

  it("blocks changes during a pending action and omits the control for hosts without it", () => {
    harness(vi.fn(), "", {
      pending: true,
      adaptiveController: { override: false, defaultEnabled: null },
    });
    expect(
      (
        screen.getByRole("button", {
          name: "Adaptive context & compute: Disabled",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    cleanup();
    harness();
    expect(
      screen.queryByRole("button", { name: /Adaptive context & compute/u }),
    ).toBeNull();
  });
});

describe("composer voice controls", () => {
  const voice = {
    supported: true,
    autoSpeakResponses: false,
    speechInputSupported: true,
    speechInputEnabled: true,
    speechInputRecording: false,
    speechInputBusy: false,
  };

  it("routes device speech settings and recording to the selected session", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "", { voice });
    fireEvent.click(
      screen.getByRole("button", { name: "Read responses aloud on device" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Start device microphone" }),
    );
    await flush();
    expect(onCommand.mock.calls.map(([command]) => command)).toEqual([
      { kind: "set-auto-speak", enabled: true },
      { kind: "set-speech-input-recording", sessionId: "A", enabled: true },
    ]);
  });

  it.each([{ speechInputBusy: true }, { speechInputEnabled: false }])(
    "prevents recording when speech input cannot start: %j",
    (state) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "", { voice: { ...voice, ...state } });
      const microphone = screen.getByRole<HTMLButtonElement>("button", {
        name: "Start device microphone",
      });
      expect(microphone.disabled).toBe(true);
      fireEvent.click(microphone);
      expect(onCommand).not.toHaveBeenCalled();
    },
  );
});

describe("composer submission guards", () => {
  it.each(["complete", "budget-limited"] as const)(
    "submits a %s goal in the newly selected mode",
    async (status) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "Verify auth", {
        composer: {
          goalMode: "native",
          availableGoalModes: ["machdoch", "native"],
        },
        goal: {
          id: "goal",
          objective: "Fix auth",
          mode: "machdoch",
          status,
          turns: 1,
          tokensUsed: 10,
          elapsedMs: 1,
          reason: "",
          createdAt: 1,
          updatedAt: 1,
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Goal" }));
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Use with next message" }),
      );
      expect(
        screen.getByRole<HTMLInputElement>("checkbox", {
          name: "Use with next message",
        }).checked,
      ).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Hide goal" }));
      expect(screen.getByText("Next message")).toBeTruthy();
      await send();
      expect(onCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "submit-message",
          prompt: "Verify auth",
          goalObjective: "Fix auth",
        }),
      );
    },
  );
  it("restores an unstarted goal after reopening without attaching it to a message", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    const view = harness(onCommand, "Fix auth");
    fireEvent.click(screen.getByRole("button", { name: "Goal" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Goal objective" }), {
      target: { value: "Verify auth\nCheck sign-out" },
    });
    view.hide();
    view.show("A", "Fix auth");
    expect(
      screen.getByRole("button", { name: "Goal" }).getAttribute("aria-pressed"),
    ).toBe("false");
    await send();
    expect(onCommand.mock.calls[0]![0]).not.toHaveProperty("goalObjective");
    fireEvent.click(screen.getByRole("button", { name: "Goal" }));
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Goal objective",
      }).value,
    ).toBe("Verify auth\nCheck sign-out");
  });

  it.each(["active", "paused", "blocked"] as const)(
    "requires enabling a saved %s goal before attaching it to a message",
    async (status) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      const view = harness(onCommand, "Fix auth", {
        goal: {
          id: "saved-goal",
          objective: "All auth tests pass",
          mode: "machdoch",
          status,
          turns: 1,
          tokensUsed: 10,
          elapsedMs: 1,
          reason: "",
          createdAt: 1,
          updatedAt: 1,
        },
      });
      expect(
        screen
          .getByRole("button", { name: "Goal" })
          .getAttribute("aria-pressed"),
      ).toBe("false");
      expect(
        screen.queryByRole("textbox", { name: "Goal objective" }),
      ).toBeNull();
      await send();
      expect(onCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          iterationCount: 1,
          iterationMode: "continue",
          kind: "submit-message",
          prompt: "Fix auth",
        }),
      );
      expect(onCommand.mock.calls[0]![0]).not.toHaveProperty("goalObjective");
      type("Verify the fix");
      fireEvent.click(screen.getByRole("button", { name: "Goal" }));
      expect(
        screen
          .getByRole("button", { name: "Goal" })
          .getAttribute("aria-pressed"),
      ).toBe("false");
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Use with next message" }),
      );
      expect(
        screen
          .getByRole("button", { name: "Goal" })
          .getAttribute("data-active"),
      ).toBe("true");
      await send();
      expect(onCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          iterationCount: 1,
          iterationMode: "continue",
          kind: "submit-message",
          prompt: "Verify the fix",
          goalObjective: "All auth tests pass",
        }),
      );
      view.show("B", "Review auth");
      expect(
        screen.queryByRole("textbox", { name: "Goal objective" }),
      ).toBeNull();
      await send();
      expect(onCommand.mock.calls.at(-1)![0]).not.toHaveProperty(
        "goalObjective",
      );
    },
  );

  it.each(["button", "keyboard"])(
    "submits the task and goal together by %s",
    async (method) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "Fix the login handler");
      fireEvent.click(screen.getByRole("button", { name: "Goal" }));
      fireEvent.change(
        screen.getByRole("textbox", { name: "Goal objective" }),
        {
          target: { value: "  All auth tests pass\nVerify sign-out  " },
        },
      );
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Use with next message" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Hide goal" }));
      expect(screen.getByText("Next message")).toBeTruthy();
      if (method === "button") await send();
      else {
        fireEvent.keyDown(input(), { key: "Enter" });
        await flush();
      }
      expect(onCommand).toHaveBeenCalledWith({
        iterationCount: 1,
        iterationMode: "continue",
        kind: "submit-message",
        sessionId: "A",
        prompt: "Fix the login handler",
        promptEnhancementMode: "off",
        interviewEnabled: false,
        goalObjective: "All auth tests pass\nVerify sign-out",
      });
      expect(input().value).toBe("");
    },
  );

  it("keeps a goal draft on failure so the task can be retried", async () => {
    const onCommand = vi
      .fn<ProductCommandHandler>()
      .mockImplementation(async (command) => command.kind !== "submit-message");
    harness(onCommand, "Fix auth");
    fireEvent.click(screen.getByRole("button", { name: "Goal" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Goal objective" }), {
      target: { value: "All auth tests pass" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Use with next message" }),
    );
    await send();
    expect(input().value).toBe("Fix auth");
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Goal objective",
      }).value,
    ).toBe("All auth tests pass");
    await send();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(2);
  });

  it.each(["hidden", "other-session", "explicit-command"])(
    "omits the goal for %s submissions",
    async (scenario) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      const view = harness(onCommand, "Fix auth");
      fireEvent.click(screen.getByRole("button", { name: "Goal" }));
      fireEvent.change(
        screen.getByRole("textbox", { name: "Goal objective" }),
        {
          target: { value: "All auth tests pass" },
        },
      );
      if (scenario !== "hidden" && scenario !== "empty")
        fireEvent.click(
          screen.getByRole("checkbox", { name: "Use with next message" }),
        );
      if (scenario === "hidden")
        fireEvent.click(screen.getByRole("button", { name: "Hide goal" }));
      if (scenario === "other-session") view.show("B", "Fix auth");
      if (scenario === "explicit-command") type("/goal clear");
      await send();
      const submissions = onCommand.mock.calls
        .map(([command]) => command)
        .filter((command) => command.kind === "submit-message");
      expect(submissions).toHaveLength(1);
      expect(submissions[0]).not.toHaveProperty("goalObjective");
    },
  );

  it("sends a parallel agent mode change for the active session", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand);
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Parallel agents: Disabled" }),
      { key: "ArrowDown" },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitemradio", { name: "Choose Read Only" }),
      );
    });
    expect(onCommand).toHaveBeenCalledWith({
      kind: "set-parallel-agent-mode",
      sessionId: "A",
      mode: "read-only",
    });
  });

  it("disables Native parallel agents with a hint while allowing managed agents with Native Goal", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "", {
      composer: {
        provider: "codex-cli",
        goalMode: "native",
        availableGoalModes: ["machdoch", "native"],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Goal" }));
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Parallel agents: Disabled" }),
      { key: "ArrowDown" },
    );
    const native = screen.getByRole<HTMLButtonElement>("menuitemradio", {
      name: "Choose Native",
    });
    expect(native.disabled).toBe(true);
    expect(
      document.getElementById(native.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Unavailable for this provider and model.");
    fireEvent.click(native);
    expect(onCommand).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitemradio", { name: "Choose Full Mode" }),
      );
    });
    expect(onCommand).toHaveBeenCalledWith({
      kind: "set-parallel-agent-mode",
      sessionId: "A",
      mode: "machdoch",
    });
  });

  it("disables parallel agents in Pose chats with a combination hint", () => {
    harness(vi.fn(), "", {
      specialKind: "pose",
      composer: { parallelAgentMode: "machdoch" },
    });
    const parallel = screen.getByRole<HTMLButtonElement>("button", {
      name: "Parallel agents: Disabled",
    });
    expect(parallel.disabled).toBe(true);
    expect(parallel.getAttribute("aria-description")).toBe(
      "Unavailable in Pose chats.",
    );
  });

  it("allows Native parallel agents when the host confirms availability", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "", {
      specialKind: "pose",
      availableParallelAgentModes: [
        "disabled",
        "read-only",
        "machdoch",
        "native",
      ],
    });
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Parallel agents: Disabled" }),
      { key: "ArrowDown" },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitemradio", { name: "Choose Native" }),
      );
    });
    expect(onCommand).toHaveBeenCalledWith({
      kind: "set-parallel-agent-mode",
      sessionId: "A",
      mode: "native",
    });
  });

  it("checks the current pointer before sending even before the responsive state updates", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "Touch draft");
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: true,
    } as MediaQueryList);
    expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(true);
    await flush();
    expect(input().value).toBe("Touch draft");
    expect(onCommand).not.toHaveBeenCalled();
  });

  it.each(["Add to draft", "Discard"])(
    "retains a failed message separately through view changes until %s",
    async (action) => {
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      );
      const view = harness(onCommand, "Original message");
      await send();
      type("Next message");
      view.hide();
      await act(async () => submission.resolve(false));
      view.show("B");
      expect(screen.queryByText("Message not sent")).toBeNull();
      view.show("A");
      expect(input().value).toBe("Next message");
      expect(screen.getByRole("alert").textContent).toContain(
        "Original message",
      );
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Send message" })
          .disabled,
      ).toBe(true);
      await send();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: action }));
      await flush();
      expect(document.activeElement).toBe(input());
      const recovered =
        action === "Add to draft"
          ? "Original message\n\nNext message"
          : "Next message";
      expect(input().value).toBe(recovered);
      expect(screen.queryByText("Message not sent")).toBeNull();
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Send message" })
          .disabled,
      ).toBe(false);
      view.hide();
      view.show("A");
      expect(input().value).toBe(recovered);
    },
  );

  it("stops the current task without submitting or clearing a follow-up draft", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "Keep this follow-up", {
      runningTaskId: "task-active",
      canCancel: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop task" }));
    await flush();
    expect(onCommand.mock.calls).toEqual([
      [{ kind: "cancel", taskId: "task-active" }],
    ]);
    expect(input().value).toBe("Keep this follow-up");
  });

  it("does not offer cancellation for a task the host cannot cancel", () => {
    harness(undefined, "Draft", { runningTaskId: "task-active" });
    expect(screen.queryByRole("button", { name: "Stop task" })).toBeNull();
  });
  it("leaves composition confirmation alone until composition ends", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "Draft");
    fireEvent.compositionStart(input());
    fireEvent.compositionUpdate(input(), { data: "日本" });
    type("日本");
    expect(
      fireEvent.keyDown(input(), { key: "Enter", isComposing: false }),
    ).toBe(true);
    await flush();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(0);
    expect(input().value).toBe("日本");
    fireEvent.compositionEnd(input(), { data: "日本" });
    fireEvent.keyDown(input(), { key: "Enter" });
    await flush();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(1);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "leaves native IME Enter alone (%j)",
    async (event) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "日本");
      expect(fireEvent.keyDown(input(), { key: "Enter", ...event })).toBe(true);
      await flush();
      expect(onCommand).not.toHaveBeenCalled();
      expect(input().value).toBe("日本");
    },
  );

  it.each(["keyboard", "button"])(
    "blocks %s submission while an external command is pending",
    async (action) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      const view = harness(onCommand, "Draft", { pending: true });
      const button = screen.getByRole<HTMLButtonElement>("button", {
        name: "Send message",
      });
      expect(button.disabled).toBe(true);
      if (action === "keyboard") fireEvent.keyDown(input(), { key: "Enter" });
      else fireEvent.click(button);
      await flush();
      expect(onCommand).not.toHaveBeenCalled();
      expect(input().value).toBe("Draft");
      view.show("A", "Draft", false);
      fireEvent.keyDown(input(), { key: "Enter" });
      await flush();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(1);
    },
  );

  it("submits ordinary Enter exactly once for repeated events before rerender", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "  Draft\n");
    act(() => {
      fireEvent.keyDown(input(), { key: "Enter" });
      fireEvent.keyDown(input(), { key: "Enter", repeat: true });
    });
    await flush();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toEqual([
      [
        {
          iterationCount: 1,
          iterationMode: "continue",
          kind: "submit-message",
          sessionId: "A",
          prompt: "Draft",
          promptEnhancementMode: "off",
          interviewEnabled: false,
        },
      ],
    ]);
    expect(input().value).toBe("");
  });

  it.each(["keyboard", "button"])(
    "blocks %s activation of a new draft before rerender and while submission is queued",
    async (action) => {
      const write = deferred();
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) => {
        if (command.kind === "submit-message") return submission.promise;
        if (command.kind === "update-draft" && command.prompt === "First")
          return write.promise;
        return Promise.resolve(true);
      });
      harness(onCommand, "Initial");
      type("First");
      await flush();
      const textarea = input();
      const button = screen.getByRole<HTMLButtonElement>("button", {
        name: "Send message",
      });
      act(() => {
        fireEvent.keyDown(textarea, { key: "Enter" });
        fireEvent.change(textarea, { target: { value: "Second" } });
        if (action === "keyboard")
          fireEvent.keyDown(textarea, { key: "Enter", repeat: true });
        else fireEvent.click(button);
      });
      expect(input().value).toBe("Second");
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Send message" })
          .disabled,
      ).toBe(true);
      fireEvent.keyDown(input(), { key: "Enter" });
      fireEvent.click(button);
      await act(async () => {
        write.resolve(true);
      });
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(1);
      await act(async () => {
        submission.resolve(true);
      });
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(1);
      expect(input().value).toBe("Second");
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Send message" })
          .disabled,
      ).toBe(false);
      await send();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(2);
    },
  );

  it.each([false, "reject"])(
    "unlocks recovered text after submission settles (%s)",
    async (result) => {
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      );
      harness(onCommand, "Draft");
      fireEvent.keyDown(input(), { key: "Enter" });
      await flush();
      await act(async () => {
        if (result === "reject") submission.reject(new Error("Send failed."));
        else submission.resolve(false);
      });
      expect(input().value).toBe("Draft");
      onCommand.mockResolvedValue(true);
      await send();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(2);
    },
  );

  it("keeps submission locked across session switches until the original request settles", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    const view = harness(onCommand, "Draft A");
    await send();
    view.show("B", "Draft B");
    fireEvent.keyDown(input(), { key: "Enter" });
    await send();
    expect(input().value).toBe("Draft B");
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(1);
    await act(async () => {
      submission.resolve(false);
    });
    expect(input().value).toBe("Draft B");
    view.show("A");
    expect(input().value).toBe("Draft A");
    view.show("B", "Draft B");
    onCommand.mockResolvedValue(true);
    await send();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(2);
  });

  it.each(["shiftKey", "altKey"])(
    "preserves default editing for Enter with %s",
    async (modifier) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "Draft");
      expect(
        fireEvent.keyDown(input(), { key: "Enter", [modifier]: true }),
      ).toBe(true);
      if (modifier === "shiftKey") {
        type("Draft\n");
        expect(input().value).toBe("Draft\n");
      }
      await flush();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(0);
    },
  );

  it.each(["ctrlKey", "metaKey"])(
    "submits once with %s and Enter",
    async (modifier) => {
      const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
      harness(onCommand, "Draft");
      expect(
        fireEvent.keyDown(input(), { key: "Enter", [modifier]: true }),
      ).toBe(false);
      await flush();
      expect(
        onCommand.mock.calls.filter(
          ([command]) => command.kind === "submit-message",
        ),
      ).toHaveLength(1);
    },
  );

  it.each([
    { draft: "", canSend: true },
    { draft: " \n\t", canSend: true },
    { draft: "Draft", canSend: false },
  ])("does not submit an ineligible draft (%j)", async ({ draft, canSend }) => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, draft, { canSend });
    fireEvent.keyDown(input(), { key: "Enter" });
    await send();
    expect(onCommand).not.toHaveBeenCalled();
    expect(input().value).toBe(draft);
  });
});

describe("session composer drafts", () => {
  it("keeps a failed original available across views and adds it before the follow-up without sending", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    const view = harness(onCommand, "  Original\n");
    await send();
    type("Follow-up");
    await act(async () => submission.resolve(false));
    view.hide();
    view.show("B", "Other session");
    expect(screen.queryByText("Message not sent")).toBeNull();
    view.show("A");
    expect(screen.getByText("Message not sent")).toBeTruthy();
    expect(input().value).toBe("Follow-up");
    await send();
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
    await flush();
    expect(input().value).toBe("  Original\n\n\nFollow-up");
    expect(document.activeElement).toBe(input());
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "  Original\n\n\nFollow-up",
    });
    expect(screen.queryByText("Message not sent")).toBeNull();
  });

  it("discards a failed original without erasing the newer draft and permits its submission", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    harness(onCommand, "Original");
    await send();
    type("Follow-up");
    await act(async () => submission.reject(new Error("Request failed")));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(input().value).toBe("Follow-up");
    expect(screen.queryByRole("alert")).toBeNull();
    onCommand.mockResolvedValue(true);
    await send();
    expect(
      onCommand.mock.calls
        .filter(([command]) => command.kind === "submit-message")
        .at(-1)?.[0],
    ).toMatchObject({ prompt: "Follow-up" });
  });

  it("restores a failed submission after leaving and reopening the chat view", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    const view = harness(onCommand, "Recover this message");
    await send();
    view.hide();
    view.show("A");
    expect(input().value).toBe("");
    await act(async () => submission.resolve(false));
    expect(input().value).toBe("Recover this message");
  });

  it("keeps a submission blocked across view changes while a draft save is pending", async () => {
    const save = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "update-draft" ? save.promise : Promise.resolve(true),
    );
    const view = harness(onCommand);
    type("First draft");
    await flush();
    await send();
    view.hide();
    view.show("A");
    type("Next message");
    await send();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send message" })
        .disabled,
    ).toBe(true);
    await act(async () => save.resolve(true));
    expect(
      onCommand.mock.calls.filter(
        ([command]) => command.kind === "submit-message",
      ),
    ).toHaveLength(1);
    expect(input().value).toBe("Next message");
  });

  it("keeps an unsaved draft when leaving and returning to the chat view", async () => {
    const view = harness(vi.fn().mockResolvedValue(false));
    type("Offline draft");
    await flush();
    view.hide();
    view.show("A", "Old server draft");
    expect(input().value).toBe("Offline draft");
  });
  it("coalesces superseded draft writes behind a slow request", async () => {
    const first = deferred();
    const onCommand = vi
      .fn<ProductCommandHandler>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(true);
    harness(onCommand);
    type("First");
    await flush();
    type("Second");
    type("Third");
    type("Latest");
    await act(async () => first.resolve(true));
    expect(
      onCommand.mock.calls.map(([command]) =>
        command.kind === "update-draft" ? command.prompt : command.kind,
      ),
    ).toEqual(["First", "Latest"]);
    expect(input().value).toBe("Latest");
  });
  it("retains distinct session drafts while snapshots lag behind typing", async () => {
    const view = harness();
    type("Draft A");
    view.show("B");
    type("Draft B");
    view.show("A");
    expect(input().value).toBe("Draft A");
    view.show("B");
    expect(input().value).toBe("Draft B");
    await flush();
  });

  it("persists exact text with the session where it was typed", async () => {
    const view = harness();
    type("  Draft A\n");
    view.show("B");
    type("Draft B");
    await flush();
    expect(view.onCommand).toHaveBeenCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "  Draft A\n",
    });
    expect(view.onCommand).toHaveBeenCalledWith({
      kind: "update-draft",
      sessionId: "B",
      prompt: "Draft B",
    });
  });

  it.each(["", "Draft B"])(
    "recovers a failed submission in A without changing B (%j)",
    async (draftB) => {
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      );
      const view = harness(onCommand);
      type("  Draft A\n");
      await send();
      view.show("B", draftB);
      await act(async () => {
        submission.resolve(false);
      });
      expect(input().value).toBe(draftB);
      view.show("A");
      expect(input().value).toBe("  Draft A\n");
      expect(onCommand).toHaveBeenLastCalledWith({
        kind: "update-draft",
        sessionId: "A",
        prompt: "  Draft A\n",
      });
    },
  );

  it.each([false, true])(
    "preserves edits made during submission when success is %s",
    async (succeeded) => {
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      );
      const view = harness(onCommand);
      type("Original");
      await send();
      type("New draft");
      await act(async () => {
        submission.resolve(succeeded);
      });
      expect(input().value).toBe("New draft");
      view.show("B");
      view.show("A", "Original");
      expect(input().value).toBe("New draft");
      expect(onCommand).toHaveBeenLastCalledWith({
        kind: "update-draft",
        sessionId: "A",
        prompt: "New draft",
      });
    },
  );

  it("does not restore a failed draft after a newer edit was deliberately erased", async () => {
    const submission = deferred();
    const view = harness((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    type("Original");
    await send();
    type("New draft");
    type("");
    await act(async () => {
      submission.resolve(false);
    });
    expect(input().value).toBe("");
    view.show("B");
    view.show("A", "Original");
    expect(input().value).toBe("");
  });

  it("clears a successful revision without resurrecting delayed snapshots", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    const view = harness(onCommand, "Original");
    await send();
    view.show("B", "Draft B");
    await act(async () => {
      submission.resolve(true);
    });
    expect(input().value).toBe("Draft B");
    view.show("A", "Original");
    expect(input().value).toBe("");
    view.show("A", "");
    view.show("A", "Original");
    expect(input().value).toBe("");
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "",
    });
  });

  it("preserves a newer revision even when its text equals the submitted text", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    harness(onCommand, "Original");
    await send();
    type("Original");
    await act(async () => {
      submission.resolve(true);
    });
    expect(input().value).toBe("Original");
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "Original",
    });
  });

  it("orders delayed draft writes before submission and its final clear", async () => {
    const write = deferred();
    const submission = deferred();
    let storedDraft = "";
    const onCommand = vi.fn<ProductCommandHandler>(async (command) => {
      if (command.kind === "submit-message") return submission.promise;
      if (command.kind === "update-draft") {
        if (command.prompt === "First") await write.promise;
        storedDraft = command.prompt;
      }
      return true;
    });
    const view = harness(onCommand);
    type("First");
    await flush();
    type("Second");
    await send();
    expect(onCommand.mock.calls.map(([command]) => command.kind)).toEqual([
      "update-draft",
    ]);
    await act(async () => {
      write.resolve(true);
    });
    expect(onCommand).toHaveBeenLastCalledWith({
      iterationCount: 1,
      iterationMode: "continue",
      kind: "submit-message",
      sessionId: "A",
      prompt: "Second",
      promptEnhancementMode: "off",
      interviewEnabled: false,
    });
    await act(async () => {
      submission.resolve(true);
    });
    expect(storedDraft).toBe("");
    view.show("B");
    view.show("A", "Second");
    expect(input().value).toBe("");
  });

  it("recovers a rejected submission and exposes its error in the originating session", async () => {
    const submission = deferred();
    const view = harness(
      (command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      "  Original\n",
    );
    await send();
    view.show("B");
    await act(async () => {
      submission.reject(new Error("Submission failed."));
    });
    expect(input().value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    view.show("A");
    expect(input().value).toBe("  Original\n");
    expect(screen.getByRole("alert").textContent).toContain("Submission failed.");
  });

  it.each([false, true])(
    "saves B independently while A is submitting when success is %s",
    async (succeeded) => {
      const submission = deferred();
      const onCommand = vi.fn<ProductCommandHandler>((command) =>
        command.kind === "submit-message"
          ? submission.promise
          : Promise.resolve(true),
      );
      const view = harness(onCommand, "Draft A");
      await send();
      view.show("B");
      type("Draft B");
      await flush();
      expect(onCommand).toHaveBeenLastCalledWith({
        kind: "update-draft",
        sessionId: "B",
        prompt: "Draft B",
      });
      await act(async () => {
        submission.resolve(succeeded);
      });
      expect(input().value).toBe("Draft B");
      view.show("A", "Draft A");
      expect(input().value).toBe(succeeded ? "" : "Draft A");
      view.show("B");
      expect(input().value).toBe("Draft B");
    },
  );

  it("preserves edits made after returning to a session before its submission fails", async () => {
    const submission = deferred();
    const onCommand = vi.fn<ProductCommandHandler>((command) =>
      command.kind === "submit-message"
        ? submission.promise
        : Promise.resolve(true),
    );
    const view = harness(onCommand, "Original");
    await send();
    view.show("B", "Draft B");
    view.show("A", "Original");
    expect(input().value).toBe("");
    type("New draft");
    await act(async () => {
      submission.resolve(false);
    });
    expect(input().value).toBe("New draft");
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "New draft",
    });
  });

  it("orders newer edits after a delayed successful submission clear", async () => {
    const clear = deferred();
    let storedDraft = "Original";
    const onCommand = vi.fn<ProductCommandHandler>(async (command) => {
      if (command.kind === "update-draft") {
        if (command.prompt === "") await clear.promise;
        storedDraft = command.prompt;
      }
      return true;
    });
    const view = harness(onCommand, "Original");
    await send();
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "",
    });
    type("New draft");
    view.show("B");
    view.show("A", "Original");
    expect(input().value).toBe("New draft");
    await act(async () => {
      clear.resolve(true);
    });
    expect(storedDraft).toBe("New draft");
    view.show("A", "");
    expect(input().value).toBe("New draft");
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "New draft",
    });
  });

  it("retains text after a rejected draft write and allows the next write to complete", async () => {
    const write = deferred();
    const onCommand = vi
      .fn<ProductCommandHandler>()
      .mockReturnValueOnce(write.promise)
      .mockResolvedValue(true);
    const view = harness(onCommand);
    type("First");
    await flush();
    await act(async () => {
      write.reject(new Error("Save failed."));
    });
    view.show("B");
    view.show("A");
    expect(input().value).toBe("First");
    expect(screen.getByRole("alert").textContent).toContain("Save failed.");
    type("Second");
    await flush();
    expect(onCommand).toHaveBeenLastCalledWith({
      kind: "update-draft",
      sessionId: "A",
      prompt: "Second",
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("composer input placeholders", () => {
  const submissions = (onCommand: ReturnType<typeof vi.fn<ProductCommandHandler>>) =>
    onCommand.mock.calls.filter(([command]) => command.kind === "submit-message");

  it("asks for placeholder values before sending the resolved prompt", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "Deploy [[branch=main]] to [[target|staging,production]]");
    await send();
    expect(submissions(onCommand)).toEqual([]);

    const dialog = screen.getByRole("dialog", { name: "Input Needed" });
    const branch = within(dialog).getByRole("textbox", {
      name: "Value for branch",
    });
    expect(branch).toHaveProperty("value", "main");
    fireEvent.change(branch, { target: { value: "release" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.change(
      within(dialog).getByRole("combobox", { name: "Value for target" }),
      { target: { value: "production" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await flush();

    expect(submissions(onCommand)).toEqual([
      [
        expect.objectContaining({
          sessionId: "A",
          prompt: "Deploy release to production",
        }),
      ],
    ]);
    expect(input().value).toBe("");
  });

  it("keeps the draft unsent when placeholder input is cancelled", async () => {
    const onCommand = vi.fn<ProductCommandHandler>().mockResolvedValue(true);
    harness(onCommand, "Merge [[branch=main]]");
    await send();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Input Needed" })).getByRole(
        "button",
        { name: "Cancel" },
      ),
    );
    await flush();

    expect(screen.queryByRole("dialog", { name: "Input Needed" })).toBeNull();
    expect(submissions(onCommand)).toEqual([]);
    expect(input().value).toBe("Merge [[branch=main]]");
  });
});

describe("composer options", () => {
  it("keeps the workspace beside the model and marks active options", () => {
    harness();
    const options = document.getElementById(
      screen
        .getByRole("button", { name: "Composer options" })
        .getAttribute("aria-controls")!,
    )!;

    expect(
      screen.getByRole("button", { name: "Workspace: No workspace" }),
    ).toBeTruthy();
    expect(
      within(options).queryByRole("button", { name: /^Workspace:/ }),
    ).toBeNull();
    expect(
      within(options)
        .getByRole("button", { name: "Execution mode: Machdoch" })
        .getAttribute("data-active"),
    ).toBe("true");
    expect(
      within(options)
        .getByRole("button", { name: "Reasoning mode: Provider default" })
        .getAttribute("data-active"),
    ).toBe("false");
  });
});
