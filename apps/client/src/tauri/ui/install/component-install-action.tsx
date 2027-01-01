import { useEffect, useRef, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import {
  formatBytes,
  installApi,
  hasPausedFiles,
  isActive,
  needsRepair,
  problemOf,
} from "./install-api";
import { InstallButton } from "./install-button";
import { useInstallCommand, useInstallSnapshot } from "./install-store";

export function ComponentInstallAction({
  component: componentId,
  onInstalled,
}: {
  component: string;
  onInstalled?: () => void;
}): JSX.Element | null {
  const { overview, error: pollError } = useInstallSnapshot();
  const { run, error } = useInstallCommand();
  const component =
    overview?.components.find((entry) => entry.id === componentId) ?? null;
  const installed = component?.state === "complete";
  const installedRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!component) return;
    if (installedRef.current === false && installed) onInstalled?.();
    installedRef.current = installed;
  }, [component, installed, onInstalled]);

  if (!overview || !component || installed) return null;

  const ids = [component.id];
  const active = isActive(component.state);
  const repair = !active && needsRepair(component);
  const problem = error ?? pollError ?? (repair ? problemOf(component) : null);

  return (
    <div className="grid gap-1.5 py-2" data-install-action={component.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-slate-300">
          {component.name} · {formatBytes(component.downloadBytes)}
        </span>
        {repair ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.repair(ids))}
          >
            {component.state === "corrupt" ? "Repair" : "Retry"}
          </Button>
        ) : active ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.pause({ components: ids }))}
          >
            Pause
          </Button>
        ) : hasPausedFiles(component) ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.resume({ components: ids }))}
          >
            Resume
          </Button>
        ) : (
          <InstallButton
            size="xs"
            variant="outline"
            disabled={component.fit === "unsupported"}
            ids={ids}
            components={overview.components}
            run={run}
          >
            {component.state === "outdated" ? "Update" : "Install"}
          </InstallButton>
        )}
      </div>
      {active ? (
        <ProgressBar
          label={`${component.name} progress`}
          value={component.state === "preparing" ? null : component.received}
          max={component.downloadBytes}
        />
      ) : null}
      {problem ? (
        <p role="alert" className="text-xs text-red-300">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
