"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/field";
import {
  allPages,
  api,
  call,
  type EventType,
  type WebhookDelivery,
  type WebhookSubscription,
} from "@/api/client";
import { FormMessage } from "@/components/form-message";
import { LoadPanel } from "@/components/load-panel";
import { StableText } from "@/components/stable-text";
import { SecretDialog } from "./secret-dialog";
import { Timestamp } from "./timestamp";
import { useToast } from "./toast";
import { WebhookDeliveries, listWebhookDeliveries } from "./webhook-deliveries";

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

export function WebhookSettings() {
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [subscriptions, setSubscriptions] = useState<
    WebhookSubscription[] | null
  >(null);
  const [opened, setOpened] = useState<{
    id: string;
    deliveries: WebhookDelivery[];
  } | null>(null);
  const [opening, setOpening] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const toast = useToast();
  const load = useCallback(async (signal?: AbortSignal) => {
    const options = signal ? { signal } : {};
    const [types, rows] = await Promise.all([
      allPages((cursor) =>
        call(
          api.GET("/event-types", {
            params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
            ...options,
          }),
        ),
      ),
      allPages((cursor) =>
        call(
          api.GET("/webhook-subscriptions", {
            params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
            ...options,
          }),
        ),
      ),
    ]);
    setEventTypes(types);
    setSubscriptions(rows);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    load(controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted)
        setLoadError(message(reason, "Loading failed."));
    });
    return () => controller.abort();
  }, [load, attempt]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selected = eventTypes
      .map((entry) => entry.type)
      .filter((type) => form.get(type) === "on");
    if (!selected.length) {
      setError("Choose at least one event.");
      return;
    }
    setPending("create");
    setError("");
    try {
      const created = await call(
        api.POST("/webhook-subscriptions", {
          body: { url: String(form.get("url")), eventTypes: selected },
        }),
      );
      setSecret(created.secret);
      await load();
    } catch (reason) {
      setError(message(reason, "Creating failed."));
    } finally {
      setPending(null);
    }
  }
  async function toggleDeliveries(id: string) {
    if (opened?.id === id) {
      setOpened(null);
      return;
    }
    setOpening(true);
    try {
      setOpened({ id, deliveries: await listWebhookDeliveries(id) });
    } catch (reason) {
      toast(message(reason, "Loading failed."), "error");
    } finally {
      setOpening(false);
    }
  }
  async function remove(subscription: WebhookSubscription) {
    setPending(subscription.id);
    try {
      await call(
        api.DELETE("/webhook-subscriptions/{id}", {
          params: { path: { id: subscription.id } },
        }),
      );
      await load();
    } catch (reason) {
      toast(message(reason, "Deleting failed."), "error");
    } finally {
      setPending(null);
    }
  }
  if (!subscriptions)
    return (
      <LoadPanel
        label="Loading webhooks…"
        error={loadError}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    );
  const descriptions = new Map(
    eventTypes.map((entry) => [entry.type, entry.description]),
  );
  return (
    <div className="cloud-settings">
      <form className="cloud-connection-setup" onSubmit={create}>
        <Field label="URL" htmlFor="webhook-url">
          <Input
            id="webhook-url"
            name="url"
            type="url"
            required
            maxLength={2048}
            placeholder="https://"
          />
        </Field>
        <fieldset>
          <legend>Events</legend>
          {eventTypes.map((entry) => (
            <label key={entry.type}>
              <input type="checkbox" name={entry.type} /> {entry.description}
            </label>
          ))}
        </fieldset>
        <div className="fleet-form-actions col-span-full">
          <Button type="submit" disabled={pending !== null}>
            <StableText
              value={pending === "create" ? "Creating…" : "Create webhook"}
              options={["Create webhook", "Creating…"]}
            />
          </Button>
          <FormMessage>{error}</FormMessage>
        </div>
      </form>
      {secret && (
        <SecretDialog
          title="Webhook"
          values={[{ label: "Signing secret", value: secret }]}
          onClose={() => setSecret("")}
        />
      )}
      {!subscriptions.length && (
        <div className="cloud-empty">
          <Webhook aria-hidden="true" />
          <p>No webhooks.</p>
        </div>
      )}
      <div className="cloud-connections">
        {subscriptions.map((subscription) => (
          <article key={subscription.id}>
            <div>
              <h2>{subscription.url}</h2>
              {subscription.disabled && <p>Disabled</p>}
              <ul>
                {subscription.eventTypes.map((type) => (
                  <li key={type}>{descriptions.get(type) ?? type}</li>
                ))}
              </ul>
              <p>
                Created <Timestamp value={subscription.createdAt} />
              </p>
            </div>
            <div className="cloud-editor-actions">
              <Button
                variant="outline"
                aria-expanded={opened?.id === subscription.id}
                disabled={opening}
                onClick={() => void toggleDeliveries(subscription.id)}
              >
                Deliveries
              </Button>
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void remove(subscription)}
              >
                <StableText
                  value={pending === subscription.id ? "Deleting…" : "Delete"}
                  options={["Delete", "Deleting…"]}
                />
              </Button>
            </div>
            {opened?.id === subscription.id && (
              <div className="min-w-0 basis-full">
                <WebhookDeliveries
                  subscriptionId={subscription.id}
                  initial={opened.deliveries}
                />
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
