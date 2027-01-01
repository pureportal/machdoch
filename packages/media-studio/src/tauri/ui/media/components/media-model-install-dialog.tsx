import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from "react";
import type {
  MediaModelDescriptor,
  MediaModelInstallPlan,
} from "../../../../core/media/contracts.js";
import {
  planMediaModelInstall,
  startMediaModelInstall,
  cancelMediaModelInstall,
} from "../media-runtime";
import { Button } from "../../components/ui/button";
import { ProgressBar } from "../../components/ui/progress-bar";
import {
  isMediaModelInstallJobActive,
  mediaDownloadMonitor,
} from "../media-download-monitor";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";

const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

export const MediaModelInstallDialog = ({
  model,
  onClose,
  onInstalled,
  onUseModel,
}: {
  model: Pick<MediaModelDescriptor, "id" | "displayName">;
  onClose: () => void;
  onInstalled: () => Promise<void>;
  onUseModel?: () => void;
}): JSX.Element => {
  const monitor = useSyncExternalStore(
    mediaDownloadMonitor.subscribe,
    mediaDownloadMonitor.getSnapshot,
  );
  const job =
    monitor.installJobs.find((entry) => entry.modelId === model.id) ?? null;
  const running = job !== null && isMediaModelInstallJobActive(job);
  const [plan, setPlan] = useState<MediaModelInstallPlan | null>(null);
  const [installed, setInstalled] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [readyToUse, setReadyToUse] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasRunning = useRef(false);

  const loadPlan = (): (() => void) => {
    let current = true;
    void planMediaModelInstall(model.id)
      .then((result) => {
        if (!current) return;
        setPlan(result);
        setInstalled(result.alreadyInstalled);
      })
      .catch((failure: unknown) => {
        if (current) setError(String(failure));
      });
    return () => {
      current = false;
    };
  };

  useEffect(loadPlan, [model.id]);

  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    return loadPlan();
  }, [running]);

  useEffect(() => {
    if (!installed) return;
    let current = true;
    void onInstalled()
      .then(() => {
        if (current) {
          setReadyToUse(true);
          setError(null);
        }
      })
      .catch(() => {
        if (current)
          setError(
            "Could not update the model list. Reopen this window to retry.",
          );
      });
    return () => {
      current = false;
    };
  }, [installed, onInstalled]);

  const start = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const result = await startMediaModelInstall(model.id);
      if (result.state === "complete") setInstalled(true);
      mediaDownloadMonitor.refresh();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setPending(false);
    }
  };

  const cancel = async (): Promise<void> => {
    setPending(true);
    try {
      await cancelMediaModelInstall(model.id);
      mediaDownloadMonitor.refresh();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setPending(false);
    }
  };

  const lacksSpace =
    plan !== null &&
    plan.availableBytes !== null &&
    plan.availableBytes < plan.diskBytes;
  const failure =
    job?.state === "failed" || job?.state === "corrupt"
      ? (job.error ?? "The download failed.")
      : null;
  const progress =
    job && job.bytesTotal > 0 ? job.bytesReceived / job.bytesTotal : 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{model.displayName}</DialogTitle>
        </DialogHeader>
        <p role="status" className="min-h-5 text-sm text-slate-300">
          {plan
            ? `${gigabytes(plan.downloadBytes)} download · ${gigabytes(plan.diskBytes)} on disk`
            : error
              ? null
              : "Preparing download…"}
        </p>
        <div className="flex h-9 flex-col justify-center gap-2 text-sm">
          {running && job ? (
            <>
              <p role="status" className="capitalize tabular-nums">
                {job.state} · {Math.round(progress * 100)}%
              </p>
              <ProgressBar
                label="Download progress"
                value={job.bytesReceived}
                max={job.bytesTotal}
              />
            </>
          ) : plan?.licenseRequiresAcceptance && !installed ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => setAccepted(event.target.checked)}
              />
              I accept {plan.licenseName}
            </label>
          ) : null}
        </div>
        <DialogFooter
          message={
            error ??
            failure ??
            (lacksSpace ? "Free up space, then reopen this download." : null)
          }
        >
          {running ? (
            <Button
              variant="outline"
              onClick={() => void cancel()}
              disabled={pending}
            >
              Cancel download
            </Button>
          ) : installed ? (
            onUseModel ? (
              <Button onClick={onUseModel} disabled={!readyToUse || pending}>
                Use model
              </Button>
            ) : (
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            )
          ) : (
            <Button
              onClick={() => void start()}
              disabled={
                pending ||
                !plan ||
                (plan.licenseRequiresAcceptance && !accepted) ||
                lacksSpace
              }
            >
              {failure ? "Retry download" : "Download model"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
