import { useEffect, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { ComponentsPanel } from "./components-panel";
import { installApi, isActive, isResumable } from "./install-api";
import { useInstallSnapshot } from "./install-store";

export function InstallStep({
  blocked,
}: {
  blocked: boolean;
}): JSX.Element | null {
  const { overview } = useInstallSnapshot();
  const [state, setState] = useState<"pending" | "open" | "closed">("pending");

  useEffect(() => {
    if (state === "pending" && overview) {
      setState(overview.setupDone ? "closed" : "open");
    }
  }, [overview, state]);

  if (state !== "open" || blocked || !overview) return null;

  const close = () => {
    setState("closed");
    void installApi
      .finishSetup()
      .catch((error: unknown) =>
        console.error("Failed to save the install step", error),
      );
  };
  const started = overview.components.some(
    (component) =>
      component.state === "complete" ||
      isActive(component.state) ||
      isResumable(component.state),
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => (next ? undefined : close())}
      commandOverlayId="install-step"
    >
      <DialogContent
        className="max-h-[90vh] max-w-3xl overflow-y-auto pt-0"
        aria-describedby={undefined}
      >
        <DialogHeader className="pt-6">
          <DialogTitle>Install components</DialogTitle>
        </DialogHeader>
        <ComponentsPanel />
        <DialogFooter>
          <Button variant={started ? "default" : "ghost"} onClick={close}>
            {started ? "Done" : "Skip"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
