import { useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type { InstallComponent } from "./install-api";
import { LicenseText } from "./license-text";

export function LicenseDialog({
  components,
  onAccept,
  onClose,
}: {
  components: readonly [InstallComponent, ...InstallComponent[]];
  onAccept: () => void;
  onClose: () => void;
}): JSX.Element {
  const [shown, setShown] = useState(components[0]);

  return (
    <Dialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      commandOverlayId="component-licenses"
    >
      <DialogContent
        className="app-settings-dialog flex h-[min(36rem,calc(100dvh-4rem))] flex-col gap-0 overflow-hidden border-slate-800 bg-slate-950 p-0 text-slate-100 sm:max-w-3xl"
        aria-describedby={undefined}
      >
        <header className="shrink-0 border-b border-slate-800 py-4 pr-14 pl-5">
          <DialogTitle>
            {components.length === 1 ? "Accept license" : "Accept licenses"}
          </DialogTitle>
        </header>
        <ul
          aria-label="Licenses"
          className="max-h-44 shrink-0 divide-y divide-(--app-border) overflow-y-auto border-b border-slate-800"
        >
          {components.map((component) => (
            <li key={component.id}>
              <button
                type="button"
                aria-pressed={component.id === shown.id}
                className={cn(
                  "flex w-full cursor-pointer items-baseline justify-between gap-4 px-5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-(--ring)/50 focus-visible:ring-inset",
                  component.id === shown.id
                    ? "bg-(--app-primary-soft)"
                    : "hover:bg-(--app-hover)",
                )}
                onClick={() => setShown(component)}
              >
                <span className="shrink-0 text-[13px] font-medium text-slate-100">
                  {component.name}
                </span>
                <span
                  className="min-w-0 truncate text-xs text-slate-400"
                  title={component.licenseName}
                >
                  {component.licenseName}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <LicenseText
          key={shown.id}
          component={shown}
          className="m-4 min-h-0 flex-1"
        />
        <footer className="flex shrink-0 justify-end gap-2 border-t border-slate-800 px-4 py-3">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onAccept}>Accept and install</Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
