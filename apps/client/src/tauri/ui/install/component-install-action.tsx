import { useEffect, useRef, useState, type JSX } from "react";
import { MessageRow } from "@machdoch/product-ui/message-row";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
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
  const [offered, setOffered] = useState(false);
  if (component && !installed && !offered) setOffered(true);

  useEffect(() => {
    if (!component) return;
    if (installedRef.current === false && installed) onInstalled?.();
    installedRef.current = installed;
  }, [component, installed, onInstalled]);

  if (!overview || !component || (installed && !offered)) return null;

  const ids = [component.id];
  const active = isActive(component.state);
  const repair = !active && needsRepair(component);
  const problem = error ?? pollError ?? (repair ? problemOf(component) : null);

  return (
    <div
      className={cn("relative py-2", installed && "invisible")}
      data-install-action={component.id}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-300">
          {component.name} · {formatBytes(component.downloadBytes)}
        </span>
        <MessageRow lines={2} fill>
          {problem}
        </MessageRow>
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
          className="absolute inset-x-0 bottom-0"
        />
      ) : null}
    </div>
  );
}
