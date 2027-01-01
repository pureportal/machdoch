"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import type {
  GitAdministration,
  GitConnection,
} from "@/lib/cloud-git-contract";
import {
  defaultGitApiUrls,
  gitProviderLabels,
  gitProviders,
  gitTokenUrl,
  type GitProvider,
} from "@/lib/git-providers";
import { CopyField } from "@/components/copy-field";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, call, ifMatch } from "@/api/client";
import { LoadPanel } from "@/components/load-panel";
import { CloudRequestError, formText } from "./api-client";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { GitConnectionCard } from "./git-connection-card";
import { GitReviewSettingsSection } from "./git-review-settings";
import { GitStatusRules } from "./git-status-rules";
import { ErrorToast } from "./toast";

const tokenHints: Record<GitProvider, string> = {
  github:
    "A classic token needs the repo, admin:repo_hook and read:org scopes. A fine-grained token needs read and write access to Contents, Issues, Pull requests, Commit statuses and Webhooks, read access to Actions, Administration and Checks, and organization Members read.",
  gitlab:
    "The token needs the api scope; maintainer access lets Machdoch add webhooks.",
};

const setupErrors: Record<string, string> = {
  app_denied: "GitHub setup was canceled.",
  app_expired: "The GitHub setup expired. Start again.",
  app_exists: "That GitHub account is already connected.",
  app_failed: "GitHub setup failed. Start again.",
};

function GitHubAppDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [owner, setOwner] = useState<"organization" | "personal">(
    "organization",
  );
  return (
    <FormDialog
      title="Connect GitHub"
      submitLabel="Continue on GitHub"
      pendingLabel="Opening GitHub…"
      open={open}
      onOpenChange={onOpenChange}
      onSubmit={async (form) => {
        const { url } = await call(
          api.POST("/github-app-setups", {
            body: {
              apiUrl: formText(form, "apiUrl"),
              owner: owner === "organization" ? formText(form, "owner") : null,
            },
          }),
        );
        location.assign(url);
      }}
    >
      <Segmented
        label="Owner"
        value={owner}
        onChange={setOwner}
        options={[
          { value: "organization", label: "Organization" },
          { value: "personal", label: "Personal account" },
        ]}
      />
      {owner === "organization" && (
        <Field label="GitHub organization" htmlFor="github-app-owner">
          <Input
            id="github-app-owner"
            name="owner"
            required
            maxLength={39}
            pattern="[A-Za-z0-9][A-Za-z0-9\-]*"
            autoComplete="off"
            spellCheck={false}
            placeholder="acme"
          />
        </Field>
      )}
      <details className="cloud-git-oauth">
        <summary>Self-hosted GitHub</summary>
        <Field label="API address" htmlFor="github-app-api-url">
          <Input
            id="github-app-api-url"
            name="apiUrl"
            type="url"
            required
            maxLength={300}
            defaultValue={defaultGitApiUrls.github}
          />
        </Field>
      </details>
    </FormDialog>
  );
}

function ProviderSection({
  provider,
  connections,
  credentialStorageAvailable,
  teams,
  addingTo,
  connectRequested,
  onAddingToChange,
  onChanged,
}: {
  provider: GitProvider;
  connections: GitConnection[];
  credentialStorageAvailable: boolean;
  teams: { id: string; name: string }[];
  addingTo: string | null;
  connectRequested: boolean;
  onAddingToChange: (connectionId: string | null) => void;
  onChanged: () => Promise<void>;
}) {
  const label = gitProviderLabels[provider];
  const [editing, setEditing] = useState<GitConnection | null | undefined>(
    undefined,
  );
  const [creatingApp, setCreatingApp] = useState(connectRequested);
  const [apiUrl, setApiUrl] = useState(defaultGitApiUrls[provider]);
  useEffect(() => {
    if (editing !== undefined)
      setApiUrl(editing?.apiUrl ?? defaultGitApiUrls[provider]);
  }, [editing, provider]);
  const tokenUrl = gitTokenUrl(provider, apiUrl, "connection");
  const app = provider === "github";
  const heading = `${provider}-heading`;
  return (
    <section className="cloud-settings-section" aria-labelledby={heading}>
      <header>
        <h2 id={heading}>{label}</h2>
        <div className="flex flex-wrap gap-2">
          {app && (
            <Button
              disabled={!credentialStorageAvailable}
              onClick={() => setCreatingApp(true)}
            >
              Connect {label}
            </Button>
          )}
          <Button
            variant={app ? "ghost" : "outline"}
            disabled={!credentialStorageAvailable}
            onClick={() => setEditing(null)}
          >
            {app ? "Use a token" : `Connect ${label}`}
          </Button>
        </div>
      </header>
      {app && (
        <GitHubAppDialog open={creatingApp} onOpenChange={setCreatingApp} />
      )}
      {!credentialStorageAvailable && (
        <p>Configure credential storage before connecting {label}.</p>
      )}
      {connections.map((connection) => (
        <GitConnectionCard
          key={connection.id}
          connection={connection}
          teams={teams}
          addingRepository={addingTo === connection.id}
          onAddingRepositoryChange={(open) =>
            onAddingToChange(open ? connection.id : null)
          }
          onReconnect={() => setEditing(connection)}
          onChanged={onChanged}
        />
      ))}
      <FormDialog
        title={editing ? `Reconnect ${editing.account}` : `Connect ${label}`}
        submitLabel="Save connection"
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
        onSubmit={async (form) => {
          if (editing === undefined) return;
          const token = formText(form, "token");
          const oauthClientSecret = formText(form, "oauthClientSecret");
          const fields = {
            apiUrl: formText(form, "apiUrl"),
            ...(token ? { token } : {}),
            automate: form.get("automate") === "on",
            codeAccess: form.get("codeAccess") === "on",
            oauthClientId: formText(form, "oauthClientId") || null,
            ...(oauthClientSecret ? { oauthClientSecret } : {}),
          };
          try {
            if (editing)
              await call(
                api.PATCH("/git-connections/{connectionId}", {
                  params: { path: { connectionId: editing.id } },
                  headers: ifMatch(editing.revision),
                  body: fields,
                }),
              );
            else
              onAddingToChange(
                (
                  await call(
                    api.POST("/git-connections", {
                      body: { provider, ...fields },
                    }),
                  )
                ).id,
              );
          } catch (reason) {
            if (reason instanceof CloudRequestError && reason.status === 412) {
              await onChanged();
              throw new Error(
                "The connection changed. Close and reopen it to review the latest version.",
              );
            }
            throw reason;
          }
          await onChanged();
        }}
      >
        <Field
          label="Access token"
          htmlFor={`${provider}-token`}
          hint={
            editing
              ? `Leave blank to keep ${editing.tokenPrefix}… for this address.`
              : tokenHints[provider]
          }
        >
          <Input
            id={`${provider}-token`}
            name="token"
            type="password"
            required={!editing}
            minLength={20}
            maxLength={400}
            autoComplete="off"
            spellCheck={false}
          />
          <a
            className={cn("cloud-git-token-link", !tokenUrl && "invisible")}
            href={tokenUrl ?? undefined}
            target="_blank"
            rel="noreferrer"
          >
            Create a token on {label}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </Field>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="automate"
            defaultChecked={editing?.automate ?? true}
          />
          Update issue status from pull requests
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="codeAccess"
            defaultChecked={editing?.codeAccess ?? true}
          />
          Code access
        </label>
        <details
          className="cloud-git-oauth"
          open={Boolean(
            editing && editing.apiUrl !== defaultGitApiUrls[provider],
          )}
        >
          <summary>Self-hosted {label}</summary>
          <Field label="API address" htmlFor={`${provider}-api-url`}>
            <Input
              id={`${provider}-api-url`}
              name="apiUrl"
              type="url"
              required
              maxLength={300}
              value={apiUrl}
              onChange={(event) => setApiUrl(event.target.value)}
            />
          </Field>
        </details>
        <details
          className="cloud-git-oauth"
          open={Boolean(editing?.oauthClientId)}
        >
          <summary>Member sign-in</summary>
          <CopyField
            label="Callback URL"
            value={
              editing?.oauthCallbackUrl ??
              `${typeof location === "undefined" ? "" : location.origin}/api/v1/integrations/${provider}/oauth/callback`
            }
          />
          <Field
            label="OAuth app client ID"
            htmlFor={`${provider}-oauth-client`}
          >
            <Input
              id={`${provider}-oauth-client`}
              name="oauthClientId"
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              defaultValue={editing?.oauthClientId ?? ""}
            />
          </Field>
          <Field
            label="OAuth app secret"
            htmlFor={`${provider}-oauth-secret`}
            hint={
              editing?.oauthClientId
                ? "Leave blank to keep the current secret."
                : undefined
            }
          >
            <Input
              id={`${provider}-oauth-secret`}
              name="oauthClientSecret"
              type="password"
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </details>
      </FormDialog>
    </section>
  );
}

export function GitSettings() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<GitAdministration | null>(null);
  const [error, setError] = useState("");
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [setupError] = useState(
    () => setupErrors[params.get("gitError") ?? ""] ?? "",
  );
  const [connected] = useState(() => params.get("gitConnected"));
  const [connectRequested] = useState(() => params.get("connect"));
  useEffect(() => {
    if (["gitError", "gitConnected", "connect"].some((key) => params.has(key)))
      router.replace(pathname);
  }, [params, pathname, router]);
  const load = useCallback(async (signal?: AbortSignal) => {
    const value = await call(api.GET("/git-settings", { signal }));
    if (signal?.aborted) return;
    setData(value);
    setError("");
  }, []);
  const refresh = useCallback(
    (signal?: AbortSignal) =>
      load(signal).catch((reason: Error) => {
        if (!signal?.aborted) setError(reason.message);
      }),
    [load],
  );
  useEffect(() => {
    const controller = new AbortController();
    const stop = pollWhileVisible(() => refresh(controller.signal), 15_000);
    return () => {
      controller.abort();
      stop();
    };
  }, [refresh]);
  const opened = useRef(false);
  const fresh = data?.connections.some(
    (connection) =>
      connection.id === connected && connection.repositories.length === 0,
  );
  useEffect(() => {
    if (!fresh || !connected || opened.current) return;
    opened.current = true;
    setAddingTo(connected);
  }, [fresh, connected]);
  const automated = data?.connections.some((connection) => connection.automate);
  return (
    <div className="cloud-settings">
      {setupError && (
        <p role="alert" className="cloud-error">
          {setupError}
        </p>
      )}
      {data ? (
        <>
          {gitProviders.map((provider) => (
            <ProviderSection
              key={provider}
              provider={provider}
              connections={data.connections.filter(
                (connection) => connection.provider === provider,
              )}
              credentialStorageAvailable={data.credentialStorageAvailable}
              teams={data.automations.map((entry) => entry.team)}
              addingTo={addingTo}
              connectRequested={connectRequested === provider}
              onAddingToChange={setAddingTo}
              onChanged={() => load()}
            />
          ))}
          {data.connections.length > 0 && (
            <GitReviewSettingsSection
              settings={data.settings}
              onChanged={() => load()}
            />
          )}
          {automated && (
            <GitStatusRules
              automations={data.automations}
              onChanged={() => load()}
            />
          )}
          <ErrorToast message={error} />
        </>
      ) : (
        <LoadPanel
          label="Loading Git settings…"
          error={error}
          onRetry={() => {
            setError("");
            void refresh();
          }}
        />
      )}
    </div>
  );
}
