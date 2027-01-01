import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { BusyLabel } from "@machdoch/product-ui/stable-label";
import type { SmartContextPack } from "./model";

export interface ContextPackDeletion {
  pack: SmartContextPack;
  ralphFlowNames: string[] | null;
  deleting: boolean;
  error: string | null;
}

export function ContextPackDeleteDialog({
  deletion,
  onCancel,
  onConfirm,
}: {
  deletion: ContextPackDeletion;
  onCancel: () => void;
  onConfirm: () => void;
}): JSX.Element {
  const { pack, ralphFlowNames, deleting, error } = deletion;
  const usingFlowNames = ralphFlowNames ?? [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !deleting) onCancel();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Delete {pack.name}?</DialogTitle>
          <DialogDescription className="h-10 overflow-y-auto">
            {usingFlowNames.length > 0
              ? `Used by ${usingFlowNames.join(", ")}.`
              : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter message={error}>
          <Button variant="outline" disabled={deleting} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={deleting || ralphFlowNames === null}
            onClick={onConfirm}
          >
            <BusyLabel busy={deleting} busyLabel="Deleting...">
              Delete pack
            </BusyLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
