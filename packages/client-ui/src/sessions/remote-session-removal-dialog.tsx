import { useState, type JSX } from "react";
import type { ProductSession } from "@machdoch/fleet-protocol";
import type { ProductCommandHandler } from "@machdoch/product-ui";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";

export type SessionRemovalKind = "session" | "history";

const removalPresentation = {
  history: {
    getTitle: () => "Clear Quick Chat history?",
    description:
      "This removes the messages, prompt history, and session memory.",
    confirmLabel: "Clear history",
    failure: "History could not be cleared. Try again.",
    command: "clear-session-history",
  },
  session: {
    getTitle: (session: ProductSession) => `Delete ${session.title}?`,
    description: "This deletes all messages in the session.",
    confirmLabel: "Delete session",
    failure: "Session could not be deleted. Try again.",
    command: "delete-session",
  },
} as const;

export function RemoteSessionRemovalDialog({
  kind,
  session,
  pending,
  onCommand,
  onClose,
}: {
  kind: SessionRemovalKind;
  session: ProductSession;
  pending: boolean;
  onCommand: ProductCommandHandler;
  onClose: () => void;
}): JSX.Element {
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { getTitle, description, confirmLabel, failure, command } =
    removalPresentation[kind];

  const remove = async (): Promise<void> => {
    setRemoving(true);
    setFailed(false);
    const removed = await onCommand({ kind: command, sessionId: session.id });
    if (removed) {
      onClose();
      return;
    }
    setRemoving(false);
    setFailed(true);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !removing) onClose();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="leading-tight">
            {getTitle(session)}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <p role="alert" className="text-sm text-(--destructive)">
            {failure}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={removing} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending || removing}
            onClick={() => void remove()}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
