"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { api, call, ifMatch } from "@/api/client";
import {
  scheduleFromApi,
  type CloudSchedule,
} from "@/lib/cloud-schedule-contract";
import { FormDialog } from "@/components/form-dialog";
import { MessageAction } from "@/components/form-message";
import { CloudRequestError } from "./api-client";

const transitionPaths = {
  pause: "/schedules/{scheduleId}/pause",
  resume: "/schedules/{scheduleId}/resume",
  archive: "/schedules/{scheduleId}/archive",
  restore: "/schedules/{scheduleId}/restore",
} as const;

export interface ScheduleTransition {
  schedule: CloudSchedule;
  field: "enabled" | "archived";
  target: boolean;
}
export function ScheduleStateDialog({
  transition,
  onClose,
  onSaved,
  returnFocus,
}: {
  transition: ScheduleTransition;
  onClose: () => void;
  onSaved: () => Promise<void>;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const [current, setCurrent] = useState(transition.schedule),
    [conflict, setConflict] = useState(""),
    [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const { field, target } = transition;
  const label =
    field === "archived"
      ? target
        ? "Archive schedule"
        : "Restore schedule"
      : target
        ? "Enable schedule"
        : "Pause schedule";
  let consequence =
    field === "archived"
      ? target
        ? "This hides the schedule and stops future occurrences. Work already started continues."
        : "The schedule returns as a paused draft."
      : !target
        ? "Future occurrences stop. Work already started continues."
        : "This creates issues in the selected team, starting with the next scheduled date.";
  if (field === "enabled" && target && current.action.kind === "run-task")
    consequence = `This authorizes up to ${current.action.maxRuns - current.admittedRuns} more AI tasks with ${(current.action.maxTokens - current.usedTokens - current.reservedTokens).toLocaleString()} tokens currently available until ${new Date(current.action.expiresAt).toISOString().replace("T", " ").replace(".000Z", " UTC")}. ${current.recurrence.kind === "fixed-delay" ? "The next task waits for the preceding task to finish." : "Dates that overlap an active task are skipped."}`;
  function loadCurrentVersion() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    void call(
      api.GET("/schedules/{scheduleId}", {
        params: { path: { scheduleId: current.id } },
        signal: abort.signal,
      }),
    )
      .then((record) => {
        if (abort.signal.aborted) return;
        setCurrent(scheduleFromApi(record));
        setConflict("");
      })
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setConflict(reason.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
  }
  return (
    <FormDialog
      open
      title={label}
      submitLabel={label}
      submitDisabled={conflict !== "" || loading}
      message={
        conflict && (
          <>
            {conflict}{" "}
            <MessageAction disabled={loading} onClick={loadCurrentVersion}>
              Load current version
            </MessageAction>
          </>
        )
      }
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      focusWhenOpenerRemoved={returnFocus}
      onSubmit={async () => {
        try {
          const path =
            transitionPaths[
              field === "archived"
                ? target
                  ? "archive"
                  : "restore"
                : target
                  ? "resume"
                  : "pause"
            ];
          await call(
            api.POST(path, {
              params: { path: { scheduleId: current.id } },
              headers: ifMatch(current.revision),
            }),
          );
          await onSaved();
        } catch (reason) {
          if (
            reason instanceof CloudRequestError &&
            reason.code === "precondition_failed"
          ) {
            setConflict(reason.message);
            return false;
          }
          throw reason;
        }
      }}
    >
      <p>{consequence}</p>
    </FormDialog>
  );
}
