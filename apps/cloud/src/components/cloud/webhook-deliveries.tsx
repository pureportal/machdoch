"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api, call, type WebhookDelivery } from "@/api/client";
import { StableText } from "@/components/stable-text";
import { Timestamp } from "./timestamp";
import { useToast } from "./toast";

const statusLabels: Record<WebhookDelivery["status"], string> = {
  pending: "Pending",
  delivered: "Delivered",
  failed: "Failed",
};

export async function listWebhookDeliveries(
  subscriptionId: string,
): Promise<WebhookDelivery[]> {
  const page = await call(
    api.GET("/webhook-subscriptions/{id}/deliveries", {
      params: { path: { id: subscriptionId }, query: { limit: 50 } },
    }),
  );
  return page.items;
}

export function WebhookDeliveries({
  subscriptionId,
  initial,
}: {
  subscriptionId: string;
  initial: WebhookDelivery[];
}) {
  const [deliveries, setDeliveries] = useState(initial);
  const [pending, setPending] = useState<string | null>(null);
  const toast = useToast();
  async function redeliver(delivery: WebhookDelivery) {
    setPending(delivery.id);
    try {
      await call(
        api.POST("/webhook-deliveries/{id}/redeliver", {
          params: { path: { id: delivery.id } },
        }),
      );
      setDeliveries(await listWebhookDeliveries(subscriptionId));
    } catch (reason) {
      toast(
        reason instanceof Error ? reason.message : "Sending failed.",
        "error",
      );
    } finally {
      setPending(null);
    }
  }
  if (!deliveries.length) return <p>No deliveries yet.</p>;
  return (
    <ul>
      {deliveries.map((delivery) => (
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
            <StableText
              value={pending === delivery.id ? "Sending…" : "Redeliver"}
              options={["Redeliver", "Sending…"]}
            />
          </Button>
        </li>
      ))}
    </ul>
  );
}
