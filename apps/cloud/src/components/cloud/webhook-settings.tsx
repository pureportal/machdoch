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
  type WebhookSubscription,
} from "@/api/client";
import { Timestamp } from "./timestamp";
import { WebhookDeliveries } from "./webhook-deliveries";

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

export function WebhookSettings() {
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [subscriptions, setSubscriptions] = useState<
    WebhookSubscription[] | null
  >(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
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
    load(controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted)
        setError(message(reason, "Loading failed."));
    });
    return () => controller.abort();
  }, [load]);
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
  async function remove(subscription: WebhookSubscription) {
    setPending(subscription.id);
    setError("");
    try {
      await call(
        api.DELETE("/webhook-subscriptions/{id}", {
          params: { path: { id: subscription.id } },
        }),
      );
      await load();
    } catch (reason) {
      setError(message(reason, "Deleting failed."));
    } finally {
      setPending(null);
    }
  }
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
        <Button type="submit" disabled={pending !== null}>
          {pending === "create" ? "Creating…" : "Create webhook"}
        </Button>
        {error && (
          <p role="alert" className="cloud-error">
            {error}
          </p>
        )}
        {secret && (
          <Field label="Signing secret" htmlFor="webhook-secret">
            <Input
              id="webhook-secret"
              readOnly
              value={secret}
              onFocus={(event) => event.target.select()}
            />
          </Field>
        )}
      </form>
      {subscriptions && !subscriptions.length && (
        <div className="cloud-empty">
          <Webhook aria-hidden="true" />
          <p>No webhooks.</p>
        </div>
      )}
      <div className="cloud-connections">
        {subscriptions?.map((subscription) => (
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
              {opened === subscription.id && (
                <WebhookDeliveries subscriptionId={subscription.id} />
              )}
            </div>
            <div className="cloud-editor-actions">
              <Button
                variant="outline"
                aria-expanded={opened === subscription.id}
                onClick={() =>
                  setOpened((current) =>
                    current === subscription.id ? null : subscription.id,
                  )
                }
              >
                Deliveries
              </Button>
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void remove(subscription)}
              >
                {pending === subscription.id ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
