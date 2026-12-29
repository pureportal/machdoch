import { useMemo } from "react";
import type { TaskExecutionInsight } from "@machdoch/fleet-protocol/task-execution-insight";
import {
  taskFileChangePageSchema,
  taskFileChangeHunkPageSchema,
  type TaskFileChangeReader,
} from "@machdoch/fleet-protocol/task-file-changes";
import type { FleetOperationTransport } from "@machdoch/product-ui";
import { ExecutionInsightRow } from "./execution-insight-row";

export function RemoteExecutionInsight({
  sessionId,
  messageId,
  execution,
  transport,
  showChangedFiles = true,
  actionsDisabled = false,
  onRetryTask,
  onContinueTask,
  onOpenWorkspaceFile,
}: {
  sessionId: string;
  messageId: string;
  execution: TaskExecutionInsight;
  transport: FleetOperationTransport;
  showChangedFiles?: boolean;
  actionsDisabled?: boolean;
  onRetryTask?: (() => void) | undefined;
  onContinueTask?: (() => void) | undefined;
  onOpenWorkspaceFile: (path: string) => void;
}): React.ReactElement {
  const reader = useMemo<TaskFileChangeReader>(
    () => ({
      getFiles: async (changeSetId, afterId) =>
        taskFileChangePageSchema.parse(
          await transport.invoke("get_session_file_change_files", {
            sessionId,
            messageId,
            changeSetId,
            limit: 100,
            ...(afterId === undefined ? {} : { afterId }),
          }),
        ),
      getHunks: async (changeSetId, fileId, afterOrdinal) =>
        taskFileChangeHunkPageSchema.parse(
          await transport.invoke("get_session_file_change_hunks", {
            sessionId,
            messageId,
            changeSetId,
            fileId,
            limit: 100,
            ...(afterOrdinal === undefined ? {} : { afterOrdinal }),
          }),
        ),
    }),
    [sessionId, messageId, transport],
  );
  return (
    <ExecutionInsightRow
      showChangedFiles={showChangedFiles}
      execution={execution}
      fileChangeReader={reader}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      actionsDisabled={actionsDisabled}
      onRetryTask={onRetryTask}
      onContinueTask={onContinueTask}
    />
  );
}
