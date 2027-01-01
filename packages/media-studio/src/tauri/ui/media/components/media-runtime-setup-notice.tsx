import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { FloatingNotification } from "../../components/ui/notification";
import {
  isMediaRuntimeSetupActive,
  mediaRuntimeSetupLabel,
  type MediaRuntimeSetupStatus,
} from "../media-runtime-setup";

const describeSetup = (
  status: MediaRuntimeSetupStatus,
  needed: boolean | null,
): string | null => {
  if (status.phase === "failed") return status.message;
  if (status.phase !== "idle") return mediaRuntimeSetupLabel(status);
  if (needed) return null;
  return mediaRuntimeSetupLabel({
    ...status,
    phase: needed === null ? "checking" : "ready",
  });
};

export const MediaRuntimeSetupNotice = ({
  status,
  needed,
  refreshFailed,
  statusUnavailable,
  onSetup,
  onRefresh,
}: {
  status: MediaRuntimeSetupStatus;
  needed: boolean | null;
  refreshFailed: boolean;
  statusUnavailable: boolean;
  onSetup: () => void;
  onRefresh: () => void;
}) => {
  const outstanding =
    status.phase === "idle" ? needed !== false : status.phase !== "ready";
  const [visible, setVisible] = useState(outstanding);
  if (outstanding && !visible) setVisible(true);
  const offersSetup =
    status.phase === "failed" || (status.phase === "idle" && needed === true);
  return (
    <>
      {refreshFailed ? (
        <FloatingNotification
          tone="error"
          title="Could not update model actions."
        >
          <Button size="sm" variant="outline" onClick={onRefresh}>
            Refresh models
          </Button>
        </FloatingNotification>
      ) : null}
      {visible ? (
        <div
          className="flex h-15 shrink-0 items-center gap-3 border-b border-slate-800 px-5 text-sm"
          role="status"
          aria-live="polite"
        >
          {isMediaRuntimeSetupActive(status) ||
          (status.phase === "idle" && needed === null) ? (
            <LoaderCircle
              aria-hidden="true"
              className="h-4 w-4 shrink-0 animate-spin"
            />
          ) : null}
          {offersSetup ? (
            <Button size="sm" variant="outline" onClick={onSetup}>
              {mediaRuntimeSetupLabel(status)}
            </Button>
          ) : null}
          <p className="line-clamp-2 min-w-0">
            {statusUnavailable
              ? "Could not check setup progress. Reconnecting…"
              : describeSetup(status, needed)}
          </p>
          {status.phase === "failed" && status.diagnostic ? (
            <details className="relative shrink-0 text-xs text-slate-400">
              <summary className="cursor-pointer">Show details</summary>
              <pre className="absolute right-0 top-full z-40 mt-2 max-h-40 w-max max-w-[min(40rem,80vw)] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-700 bg-slate-950 p-3 shadow-2xl">
                {status.diagnostic}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </>
  );
};
