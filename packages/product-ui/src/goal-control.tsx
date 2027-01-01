import type { ProductGoal } from "@machdoch/fleet-protocol";
import { MAX_GOAL_OBJECTIVE_CHARS } from "@machdoch/fleet-protocol/runtime-options";
import { Check, ChevronDown, X } from "lucide-react";
import { Select } from "radix-ui";
import { GoalIcon } from "./composer-icons";
import {
  describeGoalProgress,
  GoalLimitFields,
  useGoalLimits,
} from "./goal-limits";
import { HighlightedTextarea } from "./highlighted-textarea";
import { StableLabel } from "./stable-label";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";

const SUBMIT_LABELS = ["Start goal", "Resume goal", "Pause goal"] as const;

export function GoalTrigger({
  open,
  active,
  controls,
  disabled = false,
  onClick,
}: {
  open: boolean;
  active: boolean;
  controls: string;
  disabled?: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      id={`${controls}-trigger`}
      type="button"
      className="m-goal-trigger app-composer-toolbar-control"
      aria-label="Goal"
      aria-expanded={open}
      aria-pressed={active}
      aria-controls={controls}
      data-active={active}
      disabled={disabled}
      onClick={onClick}
    >
      <GoalIcon aria-hidden="true" />
      <span className="m-composer-control-label">Goal</span>
    </button>
  );
}

export function GoalControl({
  id,
  open,
  mode,
  modes,
  goal,
  objective,
  error,
  running,
  costLimit = false,
  disabled = false,
  onClose,
  onModeChange,
  onObjectiveChange,
  onCommand,
  onPause,
  useWithMessage = false,
  onUseWithMessageChange,
}: {
  id: string;
  open: boolean;
  mode: "machdoch" | "native";
  modes: readonly ("machdoch" | "native")[];
  goal?: ProductGoal | null | undefined;
  objective: string;
  error?: string | null;
  running: boolean;
  /** The provider reports what a run costs. */
  costLimit?: boolean;
  disabled?: boolean;
  onClose: () => void;
  onModeChange: (mode: "machdoch" | "native") => void;
  onObjectiveChange: (objective: string) => void;
  onCommand: (command: string) => void;
  onPause: () => void;
  useWithMessage?: boolean;
  onUseWithMessageChange?: (enabled: boolean) => void;
}): ReactElement {
  const objectiveId = useId();
  const disabledReasonId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const active = running && goal?.status === "active";
  const changed =
    objective.trim() !== (goal?.objective ?? "") ||
    Boolean(goal && goal.mode !== mode);
  const limits = useGoalLimits(changed ? null : goal);
  const limitReached = goal?.status === "budget-limited";
  const canResume =
    goal &&
    !changed &&
    goal.status !== "complete" &&
    (!limitReached || limits.resumeOptions !== "");
  const editedLimits = canResume ? limits.resumeOptions : limits.startOptions;
  const canUseWithMessage =
    !running && !editedLimits && Boolean(!goal || changed || canResume);
  const status = active
    ? "Active"
    : goal && !changed
      ? {
          active: "Paused",
          paused: "Paused",
          blocked: "Blocked",
          "budget-limited": "Limit reached",
          complete: "Complete",
        }[goal.status]
      : objective.trim()
        ? "Draft"
        : null;
  const summaryStatus = useWithMessage && !running ? "Next message" : status;
  const disabledReason =
    running && !active ? "Finish or stop the current task first." : null;
  const limitsNeedAttention = useRef(false);
  limitsNeedAttention.current = limitReached && !changed;
  const [limitsOpen, setLimitsOpen] = useState(false);
  const close = (): void => {
    onClose();
    document.getElementById(`${id}-trigger`)?.focus();
  };

  useEffect(() => {
    if (!open) return;
    textareaRef.current?.focus();
    setLimitsOpen(limitsNeedAttention.current);
  }, [open]);

  return (
    <>
      {!open && objective.trim() ? (
        <button
          type="button"
          className="m-goal-summary"
          disabled={disabled}
          onClick={() => document.getElementById(`${id}-trigger`)?.click()}
        >
          <GoalIcon aria-hidden="true" />
          <span className="m-goal-summary-objective">{objective}</span>
          <span className="m-goal-status">{summaryStatus}</span>
        </button>
      ) : null}
      <form
        id={id}
        className="m-goal-control"
        hidden={!open}
        aria-label="Goal"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (
            event.key === "Enter" &&
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            !event.repeat &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.requestSubmit();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !running && objective.trim()) {
            onCommand(
              canResume
                ? `/goal resume${limits.resumeOptions}`
                : `/goal ${limits.startOptions}-- ${objective.trim()}`,
            );
          }
        }}
      >
        <div className="m-goal-field">
          <div className="m-goal-heading">
            <label htmlFor={objectiveId}>
              <GoalIcon aria-hidden="true" />
              Goal
            </label>
            <Select.Root
              value={mode}
              disabled={disabled || running}
              onValueChange={(value) =>
                onModeChange(value as "machdoch" | "native")
              }
            >
              <Select.Trigger
                className="m-goal-mode-trigger"
                aria-label="Goal mode"
              >
                <Select.Value />
                <Select.Icon asChild>
                  <ChevronDown aria-hidden="true" />
                </Select.Icon>
              </Select.Trigger>
              <Select.Portal>
                <Select.Content
                  className="m-goal-mode-menu"
                  position="popper"
                  align="start"
                  sideOffset={6}
                  collisionPadding={12}
                >
                  <Select.Viewport>
                    {(["machdoch", "native"] as const).map((value) => (
                      <Select.Item
                        key={value}
                        className="m-goal-mode-option"
                        value={value}
                        disabled={!modes.includes(value)}
                        aria-describedby={
                          !modes.includes(value)
                            ? `${id}-${value}-unavailable`
                            : undefined
                        }
                      >
                        <Select.ItemText>
                          {value === "machdoch" ? "Machdoch" : "Native"}
                        </Select.ItemText>
                        {!modes.includes(value) ? (
                          <small id={`${id}-${value}-unavailable`}>
                            Unavailable for this provider.
                          </small>
                        ) : null}
                        <Select.ItemIndicator>
                          <Check aria-hidden="true" />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.Viewport>
                </Select.Content>
              </Select.Portal>
            </Select.Root>
            <span className="m-goal-status" role="status">
              {status}
            </span>
            <button
              type="button"
              className="m-goal-close"
              aria-label="Hide goal"
              onClick={close}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          <HighlightedTextarea
            ref={textareaRef}
            id={objectiveId}
            aria-label="Goal objective"
            value={objective}
            rows={2}
            maxLength={MAX_GOAL_OBJECTIVE_CHARS}
            required
            readOnly={running}
            disabled={disabled}
            onChange={(event) => onObjectiveChange(event.target.value)}
          />
          <GoalLimitFields
            limits={limits}
            costLimit={costLimit}
            open={limitsOpen}
            available={!running && !useWithMessage}
            disabled={disabled}
            onOpenChange={setLimitsOpen}
          />
          <div className="m-goal-footer">
            <div className="m-goal-messages">
              <div role="alert">{error}</div>
              {disabledReason ? (
                <p id={disabledReasonId}>{disabledReason}</p>
              ) : null}
              {goal && !changed ? <p>{describeGoalProgress(goal)}</p> : null}
              {goal?.reason && !changed ? <p>{goal.reason}</p> : null}
            </div>
            {onUseWithMessageChange ? (
              <label
                className="m-goal-use-message"
                style={{
                  visibility: canUseWithMessage ? "visible" : "hidden",
                }}
              >
                <input
                  type="checkbox"
                  checked={useWithMessage}
                  disabled={disabled || !objective.trim()}
                  onChange={(event) =>
                    onUseWithMessageChange(event.target.checked)
                  }
                />
                Use with next message
              </label>
            ) : null}
            <div className="m-goal-actions">
              {goal ? (
                <button
                  type="button"
                  disabled={disabled || running}
                  onClick={() => onCommand("/goal clear")}
                >
                  Clear goal
                </button>
              ) : null}
              {active ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={(event) => {
                    event.preventDefault();
                    onPause();
                  }}
                >
                  <StableLabel options={SUBMIT_LABELS}>Pause goal</StableLabel>
                </button>
              ) : (
                <button
                  type="submit"
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  className="m-goal-submit"
                  disabled={disabled || running || !objective.trim()}
                  aria-describedby={
                    disabledReason ? disabledReasonId : undefined
                  }
                >
                  <StableLabel options={SUBMIT_LABELS}>
                    {canResume ? "Resume goal" : "Start goal"}
                  </StableLabel>
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </>
  );
}
