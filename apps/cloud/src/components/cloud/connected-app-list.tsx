"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { allPages, api, call, type ConnectedApp } from "@/api/client";
import { connectionTrust, scopeLabels } from "./connection-labels";
import { Timestamp } from "./timestamp";

export function ConnectedAppList({
  kind,
  version = 0,
}: {
  kind: ConnectedApp["kind"];
  version?: number;
}) {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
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
      setApps(all.filter((app) => app.kind === kind));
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
  async function revoke(app: ConnectedApp) {
    setPending(app.id);
    setError("");
    try {
      await call(
        api.DELETE("/connected-apps/{connectionId}", {
          params: { path: { connectionId: app.id } },
        }),
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Revoking failed.");
    } finally {
      setPending(null);
    }
  }
  const Icon = kind === "oauth" ? Plug : KeyRound;
  return (
    <>
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
      {apps && !apps.length && (
        <div className="cloud-empty">
          <Icon aria-hidden="true" />
          <p>{kind === "oauth" ? "No connected apps." : "No access tokens."}</p>
        </div>
      )}
      <div className="cloud-connections">
        {apps?.map((app) => (
          <article key={app.id}>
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
              {app.expiresAt && (
                <p>
                  Expires <Timestamp value={app.expiresAt} />
                </p>
              )}
            </div>
            <Button
              variant="outline"
              disabled={pending !== null}
              onClick={() => void revoke(app)}
            >
              {pending === app.id ? "Revoking…" : "Revoke"}
            </Button>
          </article>
        ))}
      </div>
    </>
  );
}
