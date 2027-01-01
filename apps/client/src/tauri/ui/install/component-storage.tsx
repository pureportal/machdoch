import { FolderOpen, LoaderCircle } from "lucide-react";
import type { JSX } from "react";
import { BusyLabel } from "@machdoch/product-ui/stable-label";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { open } from "@machdoch/media-studio/tauri/ui/media/media-platform.js";
import {
  formatBytes,
  installApi,
  type Backend,
  type BackendChoice,
  type InstallOverview,
} from "./install-api";
import type { RunInstallCommand } from "./install-store";

const BACKEND_LABELS: Record<Backend, string> = {
  directml: "DirectML",
  cuda: "CUDA",
  cpu: "CPU",
};

export function ComponentStorage({
  overview,
  pending,
  run,
}: {
  overview: InstallOverview;
  pending: boolean;
  run: RunInstallCommand;
}): JSX.Element {
  const locked = pending || overview.busy || overview.moving;

  const chooseLocation = async () => {
    const folder = await open({
      directory: true,
      multiple: false,
      title: "Choose component folder",
    });
    if (typeof folder === "string") run(() => installApi.setLocation(folder));
  };

  return (
    <section
      className="grid shrink-0 gap-3 border-slate-800 p-3 text-xs text-slate-400 max-md:border-b md:border-t"
      aria-label="Storage"
    >
      <div className="grid min-w-0 gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-medium text-slate-200">Storage</h3>
          {overview.freeBytes === null ? null : (
            <span className="tabular-nums" data-testid="install-space">
              {formatBytes(overview.freeBytes)} free
            </span>
          )}
        </div>
        <span
          className="truncate"
          title={overview.location}
          data-testid="install-location"
        >
          {overview.location}
        </span>
      </div>
      <div className="flex gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={locked}
          onClick={() => void chooseLocation()}
        >
          {overview.moving ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <FolderOpen />
          )}
          <BusyLabel busy={overview.moving} busyLabel="Moving…">
            Change
          </BusyLabel>
        </Button>
        {overview.location !== overview.defaultLocation ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={locked}
            onClick={() => run(() => installApi.setLocation(null))}
          >
            Use default
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          disabled={pending || overview.moving}
          onClick={() => run(installApi.verify)}
        >
          Verify files
        </Button>
      </div>
      <label className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
        <span className="font-medium text-slate-200">Backend</span>
        <select
          className="h-7 min-w-0 rounded-md border border-slate-700 bg-slate-900 px-1.5 text-xs text-slate-200"
          value={overview.backendChoice}
          disabled={pending}
          onChange={(event) =>
            run(() =>
              installApi.setBackend(event.target.value as BackendChoice),
            )
          }
        >
          <option value="auto">
            Automatic ({BACKEND_LABELS[overview.backend]})
          </option>
          {Object.entries(BACKEND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
