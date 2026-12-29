"use client";

import { useState } from "react";
import type { ProviderBudget } from "@/lib/cloud-chat-contract";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { api, call } from "@/api/client";
import { useToast } from "./toast";

export function ProviderUsage({ providerId }: { providerId: string }) {
  const [usage, setUsage] = useState<ProviderBudget | null>(null);
  const [pending, setPending] = useState(false);
  const toast = useToast();
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void call(
            api.GET("/inference-budgets/{providerId}", {
              params: { path: { providerId } },
            }),
          )
            .then(setUsage)
            .catch((reason: Error) => toast(reason.message, "error"))
            .finally(() => setPending(false));
        }}
      >
        Usage
      </Button>
      <Dialog
        open={usage !== null}
        onOpenChange={(open) => {
          if (!open) setUsage(null);
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Token usage</DialogTitle>
          {usage && (
            <dl className="cloud-properties">
              <div>
                <dt>Day (UTC)</dt>
                <dd>{usage.budgetDay}</dd>
              </div>
              <div>
                <dt>Used</dt>
                <dd>{usage.usedTokens.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Reserved</dt>
                <dd>{usage.reservedTokens.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Daily budget</dt>
                <dd>{usage.dailyTokenBudget.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Request slots</dt>
                <dd>
                  {usage.activeRequests} / {usage.maxConcurrentRequests}
                </dd>
              </div>
            </dl>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
