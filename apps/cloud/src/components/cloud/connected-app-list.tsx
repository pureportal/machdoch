"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  allPages,
  api,
  call,
  type ConnectedApp,
  type ConnectedAppToolCall,
} from "@/api/client";
import { StableText } from "@/components/stable-text";
import { connectionTrust, scopeLabels } from "./connection-labels";
import { Timestamp } from "./timestamp";
import { ErrorToast, useToast } from "./toast";

export function ConnectedAppList({
  kind,
  version = 0,
}: {
  kind?: ConnectedApp["kind"];
  version?: number;
}) {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [opened, setOpened] = useState<{
    id: string;
    calls: ConnectedAppToolCall[];
  } | null>(null);
  const [opening, setOpening] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const toast = useToast();
  const linkedId = useSearchParams().get("app");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const all = await allPages((cursor) =>
        call(
          api.GET("/connected-apps", {
            params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
            ...(signal ? { signal } : {}),
          }),
        ),
      );
      setError("");
      setApps(kind ? all.filter((app) => app.kind === kind) : all);
    },
    [kind],
  );
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch((reason: Error) => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [load, version]);
  async function toggleToolCalls(id: string) {
    if (opened?.id === id) {
      setOpened(null);
      return;
    }
    setOpening(true);
    try {
      const page = await call(
        api.GET("/connected-apps/{connectionId}/tool-calls", {
          params: { path: { connectionId: id }, query: { limit: 50 } },
        }),
      );
      setOpened({ id, calls: page.items });
    } catch (reason) {
      toast(
        reason instanceof Error ? reason.message : "Loading failed.",
        "error",
      );
    } finally {
      setOpening(false);
    }
  }
  async function revoke(app: ConnectedApp) {
    setPending(app.id);
    try {
      await call(
        api.DELETE("/connected-apps/{connectionId}", {
          params: { path: { connectionId: app.id } },
        }),
      );
      await load();
    } catch (reason) {
      toast(
        reason instanceof Error ? reason.message : "Revoking failed.",
        "error",
      );
    } finally {
      setPending(null);
    }
  }
  const Icon = kind === "personal_access_token" ? KeyRound : Plug;
  return (
    <>
      <ErrorToast message={apps ? error : null} />
      {!apps && error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      {apps && !apps.length && (
        <div className="cloud-empty">
          <Icon aria-hidden="true" />
          <p>
            {kind === "personal_access_token"
              ? "No access tokens."
              : "No connected apps."}
          </p>
        </div>
      )}
      <div className="cloud-connections">
        {apps?.map((app) => (
          <article
            key={app.id}
            aria-current={app.id === linkedId || undefined}
            ref={app.id === linkedId ? scrollIntoView : undefined}
          >
            <div>
              <h2>{app.name}</h2>
              {connectionTrust(app.trust) && (
                <p>{connectionTrust(app.trust)}</p>
              )}
              <ul>
                {app.scopes.map((scope) => (
                  <li key={scope}>{scopeLabels[scope]}</li>
                ))}
              </ul>
              <p>
                Created <Timestamp value={app.createdAt} />
              </p>
              <p>
                {app.lastUsedAt ? (
                  <>
                    Last used <Timestamp value={app.lastUsedAt} />
                  </>
                ) : (
                  "Never used"
                )}
              </p>
              {app.expiresAt && (
                <p>
                  Expires <Timestamp value={app.expiresAt} />
                </p>
              )}
              <p>
                {app.toolCalls === 1
                  ? "1 tool call in the last 30 days"
                  : `${app.toolCalls} tool calls in the last 30 days`}
              </p>
            </div>
            <div className="cloud-editor-actions">
              {app.toolCalls > 0 && (
                <Button
                  variant="outline"
                  aria-expanded={opened?.id === app.id}
                  disabled={opening}
                  onClick={() => void toggleToolCalls(app.id)}
                >
                  Tool calls
                </Button>
              )}
              <Button
                variant="outline"
                disabled={pending !== null}
                onClick={() => void revoke(app)}
              >
                <StableText
                  value={pending === app.id ? "Revoking…" : "Revoke"}
                  options={["Revoke", "Revoking…"]}
                />
              </Button>
            </div>
            {opened?.id === app.id && (
              <div className="min-w-0 basis-full">
                <ToolCalls calls={opened.calls} />
              </div>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

function scrollIntoView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center" });
}

function ToolCalls({ calls }: { calls: ConnectedAppToolCall[] }) {
  return (
    <ul>
      {calls.map((entry) => (
        <li key={entry.requestId}>
          {entry.tool} · {entry.write ? "Write" : "Read"} ·{" "}
          <Timestamp value={entry.at} />
        </li>
      ))}
    </ul>
  );
}
