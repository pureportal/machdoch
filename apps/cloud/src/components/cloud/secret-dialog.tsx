"use client";

import { CopyField } from "@/components/copy-field";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export function SecretDialog({
  title,
  note,
  values,
  onClose,
}: {
  title: string;
  note?: string;
  values: { label: string; value: string }[];
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
        {values.map((entry) => (
          <CopyField
            key={entry.label}
            label={entry.label}
            value={entry.value}
            monospace
          />
        ))}
      </DialogContent>
    </Dialog>
  );
}
