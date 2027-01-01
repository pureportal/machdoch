import { useEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { Download, LoaderCircle, RotateCcw } from "lucide-react";
import type {
  MediaModelDescriptor,
  MediaModelDownload as MediaModelDownloadStatus,
} from "../../../../core/media/contracts.js";
import { MessageRow } from "@machdoch/product-ui/message-row";
import { Button } from "../../components/ui/button";
import { ProgressBar } from "../../components/ui/progress-bar";
import { cn } from "../../lib/utils";
import {
  cancelMediaModelInstall,
  planMediaModelInstall,
  startMediaModelInstall,
} from "../media-runtime";
import {
  isMediaModelInstallJobActive,
  mediaDownloadMonitor,
} from "../media-download-monitor";
import { MediaExternalLink } from "./media-external-link";

const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

const progressLabel = (job: MediaModelDownloadStatus | undefined): string => {
  switch (job?.state) {
    case "queued":
      return "Queued";
    case "downloading":
      return job.bytesTotal > 0
        ? `${gigabytes(job.bytesReceived)} / ${gigabytes(job.bytesTotal)} · ${Math.floor((job.bytesReceived / job.bytesTotal) * 100)}%`
        : "Downloading…";
    case "verifying":
      return "Verifying…";
    case "preparing":
      return "Preparing…";
    default:
      return "Starting…";
  }
};

const message = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export const MediaModelDownload = ({
  model,
  onInstalled,
  children,
  size,
  variant,
  className,
}: {
  model: Pick<MediaModelDescriptor, "id" | "displayName" | "license">;
  onInstalled: () => Promise<void>;
  children: ReactNode;
  size?: "sm";
  variant?: "outline";
  className?: string;
}): JSX.Element => {
  const monitor = useSyncExternalStore(
    mediaDownloadMonitor.subscribe,
    mediaDownloadMonitor.getSnapshot,
  );
  const [starting, setStarting] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestedSnapshot = useRef(monitor);
  const seenRunning = useRef(false);
  const job = monitor.installJobs.find((entry) => entry.modelId === model.id);
  const running = job !== undefined && isMediaModelInstallJobActive(job);
  const active = starting || requested || running;

  const finish = (): void => {
    seenRunning.current = false;
    setRequested(false);
    void onInstalled().catch(() =>
      setError("Could not refresh the model list. Reopen Media Studio."),
    );
  };

  useEffect(() => {
    if (running) {
      seenRunning.current = true;
      setRequested(false);
      return;
    }
    if (job) {
      seenRunning.current = false;
      setRequested(false);
      return;
    }
    if (seenRunning.current || (requested && monitor !== requestedSnapshot.current)) finish();
  }, [monitor, running, job, requested]);

  const start = async (): Promise<void> => {
    setStarting(true);
    setError(null);
    try {
      const plan = await planMediaModelInstall(model.id);
      if (plan.alreadyInstalled) {
        await onInstalled();
        return;
      }
      if (plan.availableBytes !== null && plan.availableBytes < plan.diskBytes)
        throw new Error(`Free up ${gigabytes(plan.diskBytes)} on the model drive, then retry.`);
      const started = await startMediaModelInstall(model.id);
      if (started.state === "complete") {
        await onInstalled();
        return;
      }
      requestedSnapshot.current = mediaDownloadMonitor.getSnapshot();
      setRequested(true);
      mediaDownloadMonitor.refresh();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async (): Promise<void> => {
    try {
      await cancelMediaModelInstall(model.id);
      seenRunning.current = false;
      setRequested(false);
      mediaDownloadMonitor.refresh();
    } catch (failure) {
      setError(message(failure));
    }
  };

  const failed = job?.state === "failed" || job?.state === "corrupt";
  const problem = active
    ? null
    : (error ?? (failed ? (job.error ?? "The download failed.") : null));
  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <div className="flex min-h-9 min-w-0 items-center gap-3">
        {active ? (
          <>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2 text-sm text-slate-200">
                <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
                <span role="status" className="truncate tabular-nums">
                  {model.displayName} ·{" "}
                  {progressLabel(running ? job : undefined)}
                </span>
              </div>
              <ProgressBar
                label="Download progress"
                value={
                  job?.state === "downloading" && job.bytesTotal > 0
                    ? job.bytesReceived
                    : null
                }
                max={job?.bytesTotal ?? 0}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!running}
              onClick={() => void cancel()}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant={variant}
            size={size}
            className={size ? undefined : "w-full"}
            onClick={() => void start()}
          >
            {problem ? (
              <RotateCcw className="h-4 w-4" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {problem ? "Retry download" : children}
          </Button>
        )}
      </div>
      <div className="grid *:[grid-area:1/1]">
        {model.license.requiresAcceptance ? (
          <p
            className={cn(
              "text-xs text-slate-400",
              (active || problem) && "invisible",
            )}
          >
            By downloading, you accept the{" "}
            <MediaExternalLink
              href={model.license.sourceUrl}
              className="text-sky-300 underline"
            >
              {model.license.name}
            </MediaExternalLink>
            .
          </p>
        ) : null}
        <MessageRow lines={2}>{problem}</MessageRow>
      </div>
    </div>
  );
};
