import { Play, RotateCcw } from "lucide-react";
import { type JSX, useMemo } from "react";
import { Badge } from "@machdoch/media-studio/tauri/ui/components/ui/badge.js";
import type { TaskExecutionInsight } from "@machdoch/fleet-protocol/task-execution-insight";
import type { TaskFileChangeReader } from "@machdoch/fleet-protocol/task-file-changes";
import { normalizeTaskExecutionFileChanges } from "@machdoch/fleet-protocol/task-file-change-normalization";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ControlTooltip } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { ExecutionFileChanges } from "./execution-file-changes";
import { InstructionDeliveryInsight } from "./instruction-delivery-insight";

const insightMetadataBadgeClassName =
  "app-execution-metadata h-6 cursor-default select-none rounded-md border-transparent bg-transparent px-2 py-0 text-xs font-medium text-slate-400 shadow-none";

const actionButtonClassName =
  "app-execution-action h-7 rounded-full px-2.5 text-xs font-medium shadow-none transition-colors";

export interface ExecutionInsightRowProps {
  execution: TaskExecutionInsight;
  fileChangeReader: TaskFileChangeReader;
  onOpenWorkspaceFile: (relativePath: string) => void;
  onRetryTask?: (() => void) | undefined;
  onContinueTask?: (() => void) | undefined;
  actionsDisabled?: boolean;
  showChangedFiles?: boolean;
}

export const ExecutionInsightRow = ({
  fileChangeReader,
  execution,
  onOpenWorkspaceFile,
  onRetryTask,
  onContinueTask,
  actionsDisabled = false,
  showChangedFiles = true,
}: ExecutionInsightRowProps): JSX.Element | null => {
  const fileChanges = useMemo(
    () => normalizeTaskExecutionFileChanges(execution.fileChanges),
    [execution.fileChanges],
  );
  const changedFiles = fileChanges?.files ?? [];
  const changedFilePaths = new Set(changedFiles.map((file) => file.path));
  const relatedFiles = (execution.response?.relatedFiles ?? []).filter(
    (file) => !changedFilePaths.has(file.path),
  );
  const verification = execution.response?.verification ?? [];
  const continuationCount = execution.autopilot?.continuationCount ?? 0;
  const hasInstructionDelivery = Boolean(
    execution.metadata &&
    typeof execution.metadata.instructionResolutionId === "string",
  );
  const canRetryTask = Boolean(onRetryTask);
  const canContinueTask =
    !!onContinueTask &&
    (execution.status === "executed" ||
      execution.status === "failed" ||
      execution.status === "blocked" ||
      execution.status === "cancelled");

  if (
    !canRetryTask &&
    !canContinueTask &&
    !(showChangedFiles && fileChanges) &&
    relatedFiles.length === 0 &&
    verification.length === 0 &&
    continuationCount === 0 &&
    !hasInstructionDelivery
  ) {
    return null;
  }

  return (
    <div className="app-execution-insight-row flex max-w-[90%] flex-wrap items-center gap-2">
      {continuationCount > 0 ? (
        <Badge variant="ghost" className={insightMetadataBadgeClassName}>
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-violet-300/70"
          />
          {`Auto review \u00d7${continuationCount}`}
        </Badge>
      ) : null}

      <InstructionDeliveryInsight metadata={execution.metadata} />

      {verification.length > 0 ? (
        <ControlTooltip content={verification.join(" \u2022 ")}>
          <Badge variant="ghost" className={insightMetadataBadgeClassName}>
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-300/75"
            />
            {`${verification.length} check${verification.length === 1 ? "" : "s"}`}
          </Badge>
        </ControlTooltip>
      ) : null}

      {showChangedFiles && fileChanges ? (
        <ExecutionFileChanges
          reader={fileChangeReader}
          fileChanges={fileChanges}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
        />
      ) : null}

      {canRetryTask ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          onClick={onRetryTask}
          className={`${actionButtonClassName} border-amber-400/40 bg-amber-500/15 text-amber-50 hover:border-amber-300/55 hover:bg-amber-500/25 hover:text-white`}
        >
          <RotateCcw className="size-3" />
          Retry
        </Button>
      ) : null}

      {canContinueTask ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          onClick={onContinueTask}
          className={`${actionButtonClassName} border-emerald-400/40 bg-emerald-500/15 text-emerald-50 hover:border-emerald-300/55 hover:bg-emerald-500/25 hover:text-white`}
        >
          <Play className="size-3" />
          Continue
        </Button>
      ) : null}

      {relatedFiles.map((fileReference) => (
        <Button
          key={`${execution.task}-${fileReference.path}`}
          type="button"
          variant="outline"
          size="sm"
          tooltip={`${fileReference.path} \u2014 ${fileReference.description}`}
          onClick={() => onOpenWorkspaceFile(fileReference.path)}
          className="app-related-file-button h-7 max-w-full rounded-full border-slate-700 bg-slate-950/70 px-2.5 text-xs text-slate-300 hover:bg-slate-900 hover:text-slate-100 disabled:opacity-60"
        >
          <span className="truncate">
            {fileReference.path.length <= 42
              ? fileReference.path
              : `…${fileReference.path.slice(-39)}`}
          </span>
        </Button>
      ))}
    </div>
  );
};
