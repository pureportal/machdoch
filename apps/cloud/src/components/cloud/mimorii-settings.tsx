"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  api,
  call,
  ifMatch,
  type MimoriiSettings as MimoriiAdministration,
} from "@/api/client";
import { mimoriiLogsUrl } from "@/lib/cloud-activity-contract";
import { ConfirmButton } from "@/components/confirm-button";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { LoadPanel } from "@/components/load-panel";
import { StableText } from "@/components/stable-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CloudRequestError, formText } from "./api-client";
import { RelativeTime } from "./relative-time";
import { ErrorToast, useToast } from "./toast";

type MimoriiConnection = NonNullable<MimoriiAdministration["settings"]>;
const numberFormat = new Intl.NumberFormat("en");
const readSettings = (signal?: AbortSignal) =>
  call(api.GET("/mimorii-settings", { signal }));

export function MimoriiSettings() {
  const [data, setData] = useState<MimoriiAdministration | null>(null);
  const [editing, setEditing] = useState<MimoriiConnection | null | undefined>(
    undefined,
  );
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const toast = useToast();
  async function load() {
    setData(await readSettings());
  }
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () =>
      readSettings(controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return;
          setData(value);
          setError("");
        })
        .catch((reason: Error) => {
          if (!controller.signal.aborted) setError(reason.message);
        });
    const stop = pollWhileVisible(() => refresh(), 15_000);
    return () => {
      controller.abort();
      stop();
    };
  }, [attempt]);
  if (!data)
    return (
      <LoadPanel
        label="Loading Mimorii settings…"
        error={error}
        onRetry={() => {
          setError("");
          setAttempt((value) => value + 1);
        }}
      />
    );
  const settings = data.settings;
  return (
    <section
      className="cloud-settings-section"
      aria-labelledby="mimorii-heading"
    >
      <header>
        <h2 id="mimorii-heading">Connection</h2>
        <Button
          variant="outline"
          disabled={!data.credentialStorageAvailable}
          onClick={() => setEditing(settings ?? null)}
        >
          {settings ? "Edit" : "Connect"}
        </Button>
      </header>
      <ErrorToast message={error} />
      {!data.credentialStorageAvailable && (
        <p>Configure credential storage before connecting Mimorii.</p>
      )}
      {settings && (
        <>
          <dl className="cloud-properties">
            <div>
              <dt>Address</dt>
              <dd>{settings.url}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{settings.enabled ? "Sending AI activity" : "Paused"}</dd>
            </div>
            <div>
              <dt>Last delivery</dt>
              <dd>
                {settings.deliveredAt ? (
                  <RelativeTime value={settings.deliveredAt} />
                ) : (
                  "Not yet"
                )}
              </dd>
            </div>
            <div>
              <dt>Delivered</dt>
              <dd>
                {numberFormat.format(settings.deliveredEntries)}
                {settings.rejectedEntries > 0 &&
                  ` · ${numberFormat.format(settings.rejectedEntries)} rejected`}
              </dd>
            </div>
            <div>
              <dt>Waiting</dt>
              <dd>{numberFormat.format(settings.pending)}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              aria-disabled={testing}
              aria-busy={testing}
              onClick={() => {
                if (testing) return;
                setTesting(true);
                void call(api.POST("/mimorii-settings/check", { body: {} }))
                  .then(() => toast("Mimorii received the test entry."))
                  .catch((reason: Error) => toast(reason.message, "error"))
                  .finally(() => setTesting(false));
              }}
            >
              <StableText
                value={testing ? "Sending…" : "Send test entry"}
                options={["Send test entry", "Sending…"]}
              />
            </Button>
            <Button variant="outline" asChild>
              <a
                href={mimoriiLogsUrl(settings.url)}
                target="_blank"
                rel="noreferrer"
              >
                Open logs in Mimorii
                <ArrowUpRight />
              </a>
            </Button>
            <ConfirmButton
              trigger={<Button variant="ghost">Disconnect</Button>}
              title="Disconnect Mimorii"
              description="AI activity stops being sent to Mimorii. Entries Mimorii already received stay there."
              actionLabel="Disconnect"
              onConfirm={async () => {
                await call(
                  api.DELETE("/mimorii-settings", {
                    body: {},
                    headers: ifMatch(settings.revision),
                  }),
                );
                await load();
              }}
            />
          </div>
          {settings.lastError && (
            <p role="alert" className="cloud-error">
              {settings.lastError}
              {settings.retryAt && " Retrying automatically."}
            </p>
          )}
        </>
      )}
      <FormDialog
        title={settings ? "Edit Mimorii connection" : "Connect Mimorii"}
        submitLabel="Save connection"
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
        onSubmit={async (form) => {
          if (editing === undefined) return;
          const token = formText(form, "token");
          try {
            await call(
              api.PUT("/mimorii-settings", {
                body: {
                  url: formText(form, "url"),
                  ...(token ? { token } : {}),
                  enabled: form.get("enabled") === "on",
                },
                headers: ifMatch(editing?.revision ?? 0),
              }),
            );
          } catch (reason) {
            if (
              reason instanceof CloudRequestError &&
              reason.code === "precondition_failed"
            ) {
              await load();
              throw new Error(
                "The connection changed. Close and reopen it to review the latest version.",
              );
            }
            throw reason;
          }
          await load();
        }}
      >
        <Field label="Mimorii address" htmlFor="mimorii-url">
          <Input
            id="mimorii-url"
            name="url"
            type="url"
            required
            maxLength={300}
            defaultValue={editing?.url ?? "https://mimorii.app"}
          />
        </Field>
        <Field
          label="Log source token"
          htmlFor="mimorii-token"
          hint={
            editing
              ? `Leave blank to keep ${editing.tokenPrefix}… for this address.`
              : "Create a log source in Mimorii and paste its token."
          }
        >
          <Input
            id="mimorii-token"
            name="token"
            type="password"
            required={!editing}
            maxLength={260}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={editing?.enabled ?? true}
          />
          Send AI activity
        </label>
      </FormDialog>
    </section>
  );
}
