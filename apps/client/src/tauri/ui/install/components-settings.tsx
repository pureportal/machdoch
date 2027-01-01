import { useState, type JSX } from "react";
import { MessageRow } from "@machdoch/product-ui/message-row";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { hasMediaHost } from "@machdoch/media-studio/tauri/ui/media/media-platform.js";
import { ComponentsDialog } from "./components-dialog";
import {
  formatBytes,
  installedBytes,
  isActive,
  type InstallOverview,
} from "./install-api";
import { useInstallSnapshot } from "./install-store";

const summary = ({ components }: InstallOverview): string => {
  const installed = components.filter(
    (component) => component.state === "complete",
  ).length;
  const active = components.filter((component) =>
    isActive(component.state),
  ).length;
  return [
    installed > 0
      ? `${installed} installed · ${formatBytes(installedBytes(components))}`
      : "None installed",
    active > 0 ? `${active} active` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

export function ComponentsSettings(): JSX.Element {
  const { overview, error } = useInstallSnapshot();
  const [open, setOpen] = useState(false);

  if (!hasMediaHost()) {
    return (
      <p className="py-4 text-sm text-slate-400">
        Open the desktop app to install components.
      </p>
    );
  }

  return (
    <div className="flex items-center gap-4 py-4">
      <MessageRow
        tone={error ? "error" : "hint"}
        lines={2}
        fill
        className="flex flex-col justify-center tabular-nums"
      >
        {error ?? (overview ? summary(overview) : null)}
      </MessageRow>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Manage components
      </Button>
      {open ? <ComponentsDialog onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
