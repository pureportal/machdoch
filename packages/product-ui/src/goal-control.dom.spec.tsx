import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { useState, type ComponentProps } from "react";
import { GoalControl as GoalControlView, GoalTrigger } from "./goal-control";
import { useGoalDraft } from "./use-goal-draft";

function GoalControl(
  props: Omit<
    ComponentProps<typeof GoalControlView>,
    "objective" | "onObjectiveChange"
  >,
) {
  const draft = useGoalDraft(
    "session",
    props.goal,
    props.open,
    props.running,
    props.mode,
  );
  return (
    <GoalControlView
      {...props}
      objective={draft.objective}
      error={draft.error}
      onObjectiveChange={draft.setObjective}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

describe("goal control", () => {
  it("does not submit Resume when a pause immediately changes the button", () => {
    const onCommand = vi.fn();
    function RunningGoal() {
      const [running, setRunning] = useState(true);
      return (
        <GoalControlView
          id="goal-input"
          open
          mode="machdoch"
          modes={["machdoch"]}
          objective="Fix auth"
          onObjectiveChange={vi.fn()}
          running={running}
          goal={{
            id: "goal",
            objective: "Fix auth",
            mode: "machdoch",
            status: running ? "active" : "paused",
            turns: 1,
            tokensUsed: 10,
            elapsedMs: 1,
            reason: "",
            createdAt: 1,
            updatedAt: 1,
          }}
          onClose={vi.fn()}
          onModeChange={vi.fn()}
          onCommand={onCommand}
          onPause={() => setRunning(false)}
        />
      );
    }
    render(<RunningGoal />);
    fireEvent.click(screen.getByRole("button", { name: "Pause goal" }));
    expect(screen.getByRole("button", { name: "Resume goal" })).toBeTruthy();
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume goal" }));
    expect(onCommand).toHaveBeenCalledExactlyOnceWith("/goal resume");
  });
  it("shows a save failure beside the goal without losing the typed text", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    render(
      <GoalControl
        id="goal-input"
        open
        mode="machdoch"
        modes={["machdoch"]}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={vi.fn()}
        onPause={vi.fn()}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Goal objective",
    });
    fireEvent.change(input, { target: { value: "Fix auth" } });
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(input.value).toBe("Fix auth");
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not save the goal draft; edit it to retry.",
    );
    expect(consoleError).toHaveBeenCalledOnce();
  });

  it("shows native availability for a provider with only managed goals", () => {
    render(
      <GoalControl
        id="goal-input"
        open
        mode="machdoch"
        modes={["machdoch"]}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={vi.fn()}
        onPause={vi.fn()}
      />,
    );
    const mode = screen.getByRole("combobox", {
      name: "Goal mode",
    });
    expect(mode.textContent).toBe("Machdoch");
    fireEvent.keyDown(mode, { key: "ArrowDown" });
    expect(
      screen
        .getByRole("option", {
          name: "Native",
        })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    const native = screen.getByRole("option", { name: "Native" });
    expect(
      document.getElementById(native.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Unavailable for this provider.");
  });
  it("starts in the newly selected mode instead of resuming the saved mode", () => {
    const onCommand = vi.fn();
    render(
      <GoalControl
        id="goal-input"
        open
        mode="native"
        modes={["machdoch", "native"]}
        goal={{
          id: "goal",
          objective: "Fix auth",
          mode: "machdoch",
          status: "blocked",
          turns: 1,
          tokensUsed: 10,
          elapsedMs: 1,
          reason: "Previous blocker",
          createdAt: 1,
          updatedAt: 1,
        }}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={onCommand}
        onPause={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Resume goal" })).toBeNull();
    expect(screen.queryByText("Previous blocker")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start goal" }));
    expect(onCommand).toHaveBeenCalledWith("/goal -- Fix auth");
  });
  it("separates expanded state from enabled state and keeps a running goal highlighted", () => {
    const props = {
      open: true,
      controls: "goal-input",
      onClick: vi.fn(),
    };
    const view = render(<GoalTrigger {...props} active={false} />);
    const trigger = screen.getByRole("button", { name: "Goal" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-pressed")).toBe("false");
    expect(trigger.getAttribute("data-active")).toBe("false");
    view.rerender(<GoalTrigger {...props} open={false} active={false} />);
    expect(trigger.getAttribute("aria-pressed")).toBe("false");
    expect(trigger.getAttribute("data-active")).toBe("false");
    view.rerender(<GoalTrigger {...props} open={false} active />);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("data-active")).toBe("true");
  });

  it("identifies an unstarted draft and explains why starting is disabled", () => {
    const props = {
      id: "goal-input",
      open: true,
      mode: "machdoch" as const,
      modes: ["machdoch" as const],
      onClose: vi.fn(),
      onModeChange: vi.fn(),
      onCommand: vi.fn(),
      onPause: vi.fn(),
    };
    const view = render(<GoalControl {...props} running={false} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Goal objective" }), {
      target: { value: "Fix auth" },
    });
    expect(screen.getByRole("status").textContent).toBe("Draft");
    expect(props.onCommand).not.toHaveBeenCalled();

    view.rerender(<GoalControl {...props} running />);
    const start = screen.getByRole<HTMLButtonElement>("button", {
      name: "Start goal",
    });
    expect(start.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Draft");
    expect(
      document.getElementById(start.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Finish or stop the current task first.");
    fireEvent.click(start);
    expect(props.onCommand).not.toHaveBeenCalled();

    view.rerender(<GoalControl {...props} running={false} />);
    expect(start.disabled).toBe(false);
    expect(start.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(start);
    expect(props.onCommand).toHaveBeenCalledExactlyOnceWith(
      "/goal -- Fix auth",
    );
  });

  it.each([
    "All auth tests pass",
    "clear",
    "mode native",
    "--tokens 10 Fix auth",
  ])(
    "starts the literal objective %s and selects its execution mode",
    (objective) => {
      const onCommand = vi.fn();
      const onModeChange = vi.fn();
      render(
        <GoalControl
          id="goal-input"
          open
          onClose={vi.fn()}
          mode="machdoch"
          modes={["machdoch", "native"]}
          running={false}
          onModeChange={onModeChange}
          onCommand={onCommand}
          onPause={vi.fn()}
        />,
      );
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Goal mode" }), {
        key: "ArrowDown",
      });
      fireEvent.click(screen.getByRole("option", { name: "Native" }));
      expect(onModeChange).toHaveBeenCalledWith("native");
      fireEvent.change(
        screen.getByRole("textbox", { name: "Goal objective" }),
        {
          target: { value: objective },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Start goal" }));
      expect(onCommand).toHaveBeenCalledWith(`/goal -- ${objective}`);
    },
  );
  it("offers pause while active and resume after an interruption", () => {
    const onPause = vi.fn();
    const onCommand = vi.fn();
    const goal = {
      id: "goal",
      objective: "All tests pass",
      mode: "machdoch" as const,
      status: "active" as const,
      turns: 2,
      tokensUsed: 120,
      elapsedMs: 100,
      reason: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const props = {
      id: "goal-input",
      open: true,
      onClose: vi.fn(),
      mode: "machdoch" as const,
      modes: ["machdoch" as const],
      goal,
      onPause,
      onCommand,
      onModeChange: vi.fn(),
    };
    const view = render(<GoalControl {...props} running />);
    expect(screen.getByRole("status").textContent).toBe("Active");
    expect(
      screen.queryByText("Finish or stop the current task first."),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Start goal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pause goal" }));
    expect(onPause).toHaveBeenCalledOnce();
    view.rerender(<GoalControl {...props} running={false} />);
    expect(screen.getByRole("status").textContent).toBe("Paused");
    fireEvent.click(screen.getByRole("button", { name: "Resume goal" }));
    expect(onCommand).toHaveBeenCalledWith("/goal resume");
  });
  it("does not offer resume when a budget is exhausted", () => {
    const goal = {
      id: "goal",
      objective: "All tests pass",
      mode: "machdoch" as const,
      status: "budget-limited" as const,
      turns: 2,
      tokensUsed: 120,
      elapsedMs: 100,
      reason: "Turn limit reached.",
      createdAt: 1,
      updatedAt: 1,
    };
    render(
      <GoalControl
        id="goal-input"
        open
        onClose={vi.fn()}
        mode="machdoch"
        modes={["machdoch"]}
        goal={goal}
        running={false}
        onModeChange={vi.fn()}
        onCommand={vi.fn()}
        onPause={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Resume goal" })).toBeNull();
    expect(screen.getByRole("button", { name: "Clear goal" })).toBeDefined();
  });

  it("starts a goal with the entered limits", () => {
    const onCommand = vi.fn();
    render(
      <GoalControl
        id="goal-input"
        open
        costLimit
        mode="machdoch"
        modes={["machdoch"]}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={onCommand}
        onPause={vi.fn()}
        onUseWithMessageChange={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Goal objective" }), {
      target: { value: "Fix auth" },
    });
    expect(screen.getByRole("checkbox")).toBeDefined();
    fireEvent.click(screen.getByText("Limits"));
    fireEvent.change(screen.getByLabelText("Turns"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Cost ($)"), {
      target: { value: "2.5" },
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start goal" }));
    expect(onCommand).toHaveBeenCalledExactlyOnceWith(
      "/goal --turns 10 --cost 2.5 -- Fix auth",
    );
  });

  it("shows progress against each limit and resumes with a raised one", () => {
    const onCommand = vi.fn();
    render(
      <GoalControl
        id="goal-input"
        open
        mode="machdoch"
        modes={["machdoch"]}
        goal={{
          id: "goal",
          objective: "Fix auth",
          mode: "machdoch",
          status: "budget-limited",
          turns: 5,
          turnBudget: 5,
          tokensUsed: 1_234_567,
          tokenBudget: 2_000_000,
          elapsedMs: 12.5 * 60_000,
          timeBudgetMs: 60 * 60_000,
          costUsd: 1.2,
          verifiedRequirements: 2,
          totalRequirements: 4,
          reason: "Turn limit reached.",
          createdAt: 1,
          updatedAt: 1,
        }}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={onCommand}
        onPause={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        "5 of 5 turns · 12 of 60 min · 1.2M of 2M tokens · $1.20 · 2 of 4 verified",
      ),
    ).toBeDefined();
    expect(screen.queryByLabelText("Cost ($)")).toBeNull();
    fireEvent.change(screen.getByLabelText("Turns"), {
      target: { value: "8" },
    });
    fireEvent.change(screen.getByLabelText("Minutes"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Resume goal" }));
    expect(onCommand).toHaveBeenCalledExactlyOnceWith(
      "/goal resume --turns 8 --minutes 0",
    );
  });

  it("keeps a multiline draft when hidden and reopened", () => {
    const props = {
      id: "goal-input",
      mode: "machdoch" as const,
      modes: ["machdoch" as const],
      running: false,
      onClose: vi.fn(),
      onModeChange: vi.fn(),
      onCommand: vi.fn(),
      onPause: vi.fn(),
    };
    const view = render(<GoalControl {...props} open />);
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Goal objective",
    });
    fireEvent.change(input, { target: { value: "Fix auth\nVerify sign-in" } });
    view.rerender(<GoalControl {...props} open={false} />);
    expect(
      screen.queryByRole("textbox", { name: "Goal objective" }),
    ).toBeNull();
    view.rerender(<GoalControl {...props} open />);
    expect(input.value).toBe("Fix auth\nVerify sign-in");
    expect(document.activeElement).toBe(input);
    fireEvent.click(screen.getByRole("button", { name: "Start goal" }));
    expect(props.onCommand).toHaveBeenCalledWith(
      "/goal -- Fix auth\nVerify sign-in",
    );
  });

  it("starts an edited objective instead of resuming the saved goal", () => {
    const onCommand = vi.fn();
    render(
      <GoalControl
        id="goal-input"
        open
        mode="machdoch"
        modes={["machdoch"]}
        goal={{
          id: "goal",
          objective: "Fix auth",
          mode: "machdoch",
          status: "paused",
          turns: 2,
          tokensUsed: 120,
          elapsedMs: 100,
          reason: "",
          createdAt: 1,
          updatedAt: 1,
        }}
        running={false}
        onClose={vi.fn()}
        onModeChange={vi.fn()}
        onCommand={onCommand}
        onPause={vi.fn()}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Goal objective",
    });
    expect(input.value).toBe("Fix auth");
    fireEvent.change(input, {
      target: { value: "Fix auth and verify sign-out" },
    });
    expect(screen.getByRole("status").textContent).toBe("Draft");
    expect(screen.queryByRole("button", { name: "Resume goal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start goal" }));
    expect(onCommand).toHaveBeenCalledWith(
      "/goal -- Fix auth and verify sign-out",
    );
  });
});
