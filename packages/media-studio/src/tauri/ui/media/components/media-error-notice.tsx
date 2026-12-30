import { CopyContextMenu } from "../../components/ui/copy-context-menu";
import { RotateCw } from "lucide-react";
import type { JSX } from "react";
import type {
  MediaErrorAction,
  MediaErrorDetail,
} from "../../../../core/media/contracts.js";
import { Button } from "../../components/ui/button";
import { AppNotification } from "../../components/ui/notification";

export const MediaErrorTechnicalDetails = ({
  error,
}: {
  error: MediaErrorDetail;
}): JSX.Element => (
  <details className="mt-1 text-xs text-slate-400">
    <summary className="cursor-pointer select-none outline-none hover:text-slate-200 focus-visible:text-slate-200">
      Technical details
    </summary>
    <CopyContextMenu
      values={[
        {
          label: "Copy diagnostic",
          value: [
            error.code,
            error.technicalDiagnostic,
            error.context.operation,
            error.context.runId,
            error.context.nodeId,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ]}
    >
      <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/45 p-2.5 font-mono">
        <p className="whitespace-pre-wrap break-words leading-4">
          {error.code} · {error.technicalDiagnostic}
        </p>
        <p className="mt-1.5 break-words text-slate-500">
          operation {error.context.operation ?? "unknown"}
          {error.context.runId ? ` · run ${error.context.runId}` : ""}
          {error.context.nodeId ? ` · node ${error.context.nodeId}` : ""}
        </p>
      </div>
    </CopyContextMenu>
  </details>
);

interface MediaErrorNoticeProps {
  error: MediaErrorDetail;
  onAction: (action: MediaErrorAction["id"]) => void;
  onDismiss: () => void;
}

export const MediaErrorNotice = ({
  error,
  onAction,
  onDismiss,
}: MediaErrorNoticeProps): JSX.Element => (
  <AppNotification
    tone="error"
    presentation="floating"
    title={
      error.code === "QUALITY_GATE_FAILED"
        ? "Quality checks stopped this run."
        : error.message
    }
    titleId="media-error-title"
    dismissAfterMs={null}
    dismissLabel="Dismiss Media Studio error"
    onDismiss={onDismiss}
    className="absolute inset-x-4 top-4 z-40 mx-auto max-h-[calc(100%-2rem)] w-auto max-w-xl overflow-y-auto"
  >
    {error.partialOutputsExist ? (
      <p className="mt-1.5 text-xs text-rose-100/65">
        Generated assets remain in Assets.
      </p>
    ) : null}

    {error.suggestedActions.length > 0 ? (
      <div className="mt-3 flex flex-wrap gap-2">
        {error.suggestedActions
          .filter(
            (action) =>
              (action.id !== "review-input" || Boolean(error.context.runId)) &&
              action.id !== "choose-location",
          )
          .map((action) => (
            <Button
              key={action.id}
              type="button"
              size="sm"
              variant="outline"
              tooltip={action.description}
              onClick={() =>
                onAction(
                  action.id === "review-input" ? "review-run" : action.id,
                )
              }
              className="h-7 border-rose-300/20 bg-slate-950/25 px-2.5 text-[9px] text-rose-100 hover:bg-rose-300/10"
            >
              {action.id === "refresh" || action.id === "retry" ? (
                <RotateCw className="mr-1.5 h-3 w-3" />
              ) : null}
              {action.id === "review-input"
                ? "Review results"
                : action.id === "retry"
                  ? error.context.runId
                    ? "Edit and rerun"
                    : "Refresh"
                  : action.label}
            </Button>
          ))}
      </div>
    ) : null}

    <div className="mt-2">
      <MediaErrorTechnicalDetails error={error} />
    </div>
  </AppNotification>
);
