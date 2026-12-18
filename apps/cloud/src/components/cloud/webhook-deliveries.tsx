"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, call, type WebhookDelivery } from "@/api/client";
import { Timestamp } from "./timestamp";

const statusLabels: Record<WebhookDelivery["status"], string> = {
  pending: "Pending",
  delivered: "Delivered",
  failed: "Failed",
};

export function WebhookDeliveries({
  subscriptionId,
}: {
  subscriptionId: string;
}) {
  const [deliveries, setDeliveries] = useState<WebhookDelivery[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const page = await call(
        api.GET("/webhook-subscriptions/{id}/deliveries", {
          params: { path: { id: subscriptionId }, query: { limit: 50 } },
          ...(signal ? { signal } : {}),
        }),
      );
      setDeliveries(page.items);
    },
    [subscriptionId],
  );
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch((reason: Error) => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [load]);
  async function redeliver(delivery: WebhookDelivery) {
    setPending(delivery.id);
    setError("");
    try {
      await call(
        api.POST("/webhook-deliveries/{id}/redeliver", {
          params: { path: { id: delivery.id } },
        }),
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sending failed.");
    } finally {
      setPending(null);
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      {deliveries && !deliveries.length && <p>No deliveries yet.</p>}
      <ul>
        {deliveries?.map((delivery) => (
          <li key={delivery.id}>
            {delivery.eventType} · {statusLabels[delivery.status]}
            {delivery.lastStatus !== null && ` · ${delivery.lastStatus}`}
            {delivery.lastError && ` · ${delivery.lastError}`} ·{" "}
            <Timestamp value={delivery.createdAt} />{" "}
            <Button
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={() => void redeliver(delivery)}
            >
              {pending === delivery.id ? "Sending…" : "Redeliver"}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
