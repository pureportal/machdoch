"use client";

import type { AutomationWebhook } from "@/lib/cloud-automation-contract";
import { CopyField } from "@/components/copy-field";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export function AutomationWebhookDialog({
  webhook,
  onClose,
}: {
  webhook: AutomationWebhook;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Webhook address</DialogTitle>
        <p className="text-sm text-muted-foreground">
          Copy both now. They are shown only once.
        </p>
        <CopyField label="POST JSON to" value={webhook.url} monospace />
        <CopyField label="Signing secret" value={webhook.secret} monospace />
      </DialogContent>
    </Dialog>
  );
}
