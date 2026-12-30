import { LoaderCircle } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  isMediaRuntimeSetupActive,
  mediaRuntimeSetupLabel,
  type MediaRuntimeSetupStatus,
} from "../media-runtime-setup";

export const MediaRuntimeSetupNotice = ({
  status,
  needed,
  supported,
  refreshFailed,
  statusUnavailable,
  onSetup,
  onRefresh,
}: {
  status: MediaRuntimeSetupStatus;
  needed: boolean;
  supported: boolean;
  refreshFailed: boolean;
  statusUnavailable: boolean;
  onSetup: () => void;
  onRefresh: () => void;
}) => {
  if (
    !supported ||
    (status.phase === "idle" && !needed && !refreshFailed && !statusUnavailable)
  )
    return null;
  const active = isMediaRuntimeSetupActive(status);
  return (
    <div className="shrink-0 border-b border-slate-800 px-5 py-3">
      <div
        className="flex min-h-8 flex-wrap items-center gap-3 text-sm"
        role="status"
        aria-live="polite"
      >
        {active ? (
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
        ) : null}
        {status.phase === "failed" ? (
          <p>{status.message}</p>
        ) : active || status.phase === "ready" ? (
          <p>{mediaRuntimeSetupLabel(status)}</p>
        ) : null}
        {status.phase === "idle" || status.phase === "failed" ? (
          <Button size="sm" variant="outline" onClick={onSetup}>
            {mediaRuntimeSetupLabel(status)}
          </Button>
        ) : null}
        {status.phase === "failed" && status.diagnostic ? (
          <details className="relative text-xs text-slate-400">
            <summary className="cursor-pointer">Show details</summary>
            <pre className="absolute left-0 top-full z-40 mt-2 max-h-40 w-max max-w-[min(40rem,80vw)] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-700 bg-slate-950 p-3 shadow-2xl">
              {status.diagnostic}
            </pre>
          </details>
        ) : null}
        {statusUnavailable ? (
          <p>Could not check setup progress. Reconnecting…</p>
        ) : null}
        {refreshFailed ? (
          <>
            <p>Could not update model actions.</p>
            <Button size="sm" variant="outline" onClick={onRefresh}>
              Refresh models
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
};
