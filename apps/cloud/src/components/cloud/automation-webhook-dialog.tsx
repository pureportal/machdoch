"use client";

import type { AutomationWebhook } from "@/lib/cloud-automation-contract";
import { SecretDialog } from "./secret-dialog";

export function AutomationWebhookDialog({
  webhook,
  onClose,
}: {
  webhook: AutomationWebhook;
  onClose: () => void;
}) {
  return (
    <SecretDialog
      title="Webhook address"
      note="Copy both now. They are shown only once."
      values={[
        { label: "POST JSON to", value: webhook.url },
        { label: "Signing secret", value: webhook.secret },
      ]}
      onClose={onClose}
    />
  );
}
