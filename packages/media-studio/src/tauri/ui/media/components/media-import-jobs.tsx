import { MessageRow } from "@machdoch/product-ui/message-row";
import { FolderInput, LoaderCircle, X } from "lucide-react";
import { useState, useSyncExternalStore, type JSX } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { mediaImportQueue, type MediaImportJob } from "../media-import-queue";
import { Button } from "../../components/ui/button";
import { ProgressBar } from "../../components/ui/progress-bar";
import { cn } from "../../lib/utils";
import { civitaiFileSize } from "../../../../core/media/civitai.js";

const jobStatusLabel = (job: MediaImportJob): string => {
  if (job.cancelling && job.status === "downloading") return "Cancelling…";
  switch (job.status) {
    case "queued":
      return "Queued";
    case "downloading":
      if (!job.total) return "Downloading";
      return (job.received ?? 0) >= job.total
        ? "Verifying…"
        : `Downloading · ${civitaiFileSize(job.received ?? 0)} / ${civitaiFileSize(job.total)}`;
    case "importing":
      return "Importing";
    case "completed":
      return "Imported";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
  }
};

const jobWarning = (job: MediaImportJob): string | null =>
  job.warning && !["completed", "cancelled"].includes(job.status)
    ? job.warning
    : null;

export const MediaImportJobs = ({
  onOpen,
}: {
  onOpen?: (resourceId: string) => void;
}): JSX.Element => {
  const [open, setOpen] = useState(false);
  const jobs = useSyncExternalStore(
    mediaImportQueue.subscribe,
    mediaImportQueue.getSnapshot,
  );
  const visibleJobs = jobs.filter((job) => !job.downloadKey);
  const activeCount = visibleJobs.filter((job) => ["queued", "downloading", "importing"].includes(job.status)).length;
  const failedCount = visibleJobs.filter((job) => job.status === "failed").length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={cn(!visibleJobs.length && "invisible")} aria-label={`Imports, ${activeCount} active${failedCount ? `, ${failedCount} failed` : ""}`}>
          {activeCount ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FolderInput className="h-4 w-4" />}
          Imports
          <span className={failedCount ? "min-w-[2ch] text-rose-300 tabular-nums" : "min-w-[2ch] tabular-nums"}>{activeCount || failedCount || visibleJobs.length}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-h-[min(28rem,var(--radix-popover-content-available-height))] border-slate-700 bg-slate-950 p-4 text-slate-100">
      <section aria-label="Imports">
      <h3 className="py-1 text-xs font-medium text-slate-300">
        Imports
      </h3>
      {visibleJobs.map((job) => (
        <div
          key={job.id}
          className="relative py-2 text-xs"
        >
          <div className="flex h-8 items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-slate-200">
              {job.label}
            </span>
            {job.resourceId && onOpen ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setOpen(false); onOpen(job.resourceId!); }}
              >
                View
              </Button>
            ) : null}
            {job.status === "failed" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => mediaImportQueue.retry(job.id)}
              >
                Retry
              </Button>
            ) : null}
            {job.status === "downloading" || job.status === "queued" ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={job.cancelling}
                onClick={() => mediaImportQueue.cancel(job.id)}
              >
                Cancel
              </Button>
            ) : job.status !== "importing" ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Dismiss ${job.label}`}
                onClick={() => mediaImportQueue.dismiss(job.id)}
              >
                <X className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
          <MessageRow
            tone={job.error ? "error" : jobWarning(job) ? "warning" : "hint"}
            lines={2}
            className="tabular-nums"
          >
            {job.error ??
              [jobStatusLabel(job), jobWarning(job)].filter(Boolean).join(" · ")}
          </MessageRow>
          {job.status === "downloading" && job.total ? (
            <ProgressBar
              label={`Download ${job.label}`}
              value={job.received ?? 0}
              max={job.total}
              className="absolute inset-x-0 bottom-0.5 h-1"
            />
          ) : null}
        </div>
      ))}
    </section>
      </PopoverContent>
    </Popover>
  );
};
