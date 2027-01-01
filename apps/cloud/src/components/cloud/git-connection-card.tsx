"use client";

import { DropdownMenu } from "radix-ui";
import { useState } from "react";
import { ChevronDown, Lock, Trash2 } from "lucide-react";
import type {
  GitConnection,
  GitRepositorySettingsInput,
} from "@/lib/cloud-git-contract";
import {
  defaultGitApiUrls,
  gitProviderLabels,
  type GitProvider,
} from "@/lib/git-providers";
import { ConfirmButton } from "@/components/confirm-button";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { api, call, ifMatch } from "@/api/client";
import { StableText } from "@/components/stable-text";
import { Switch } from "@/components/ui/switch";
import { GitRepositoryPicker } from "./git-repository-picker";
import { RelativeTime } from "./relative-time";
import { useToast } from "./toast";

const webhookEvents: Record<GitProvider, string> = {
  github:
    "push, pull request, pull request review, review comment, issue, issue comment, check run and check suite events",
  gitlab:
    "push, tag push, merge request, issue, comment and pipeline events, and use the secret as its secret token",
};

function updateRepository(
  repositoryId: string,
  settings: GitRepositorySettingsInput,
) {
  return call(
    api.PUT("/git-repositories/{repositoryId}/settings", {
      params: { path: { repositoryId } },
      body: settings,
    }),
  );
}

export function GitConnectionCard({
  connection,
  teams,
  addingRepository,
  onAddingRepositoryChange,
  onReconnect,
  onChanged,
}: {
  connection: GitConnection;
  teams: { id: string; name: string }[];
  addingRepository: boolean;
  onAddingRepositoryChange: (open: boolean) => void;
  onReconnect: () => void;
  onChanged: () => Promise<void>;
}) {
  const label = gitProviderLabels[connection.provider];
  const [pending, setPending] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const toast = useToast();
  const withoutWebhook = connection.repositories.filter(
    (repository) => !repository.webhook,
  );
  const perform = (action: () => Promise<unknown>) => {
    if (pending) return;
    setPending(true);
    void action()
      .then(onChanged)
      .catch((reason: Error) => toast(reason.message, "error"))
      .finally(() => setPending(false));
  };
  const heading = `git-connection-${connection.id}`;
  return (
    <article className="cloud-git-connection" aria-labelledby={heading}>
      <header>
        <div className="min-w-0">
          <h3 id={heading}>{connection.account}</h3>
          <p className="relative">
            <span className={connection.lastError ? "invisible" : undefined}>
              {connection.enabledBy ?? "Former member"} ·{" "}
              <RelativeTime value={connection.connectedAt} />
              {connection.apiUrl !== defaultGitApiUrls[connection.provider] &&
                ` · ${connection.apiUrl}`}
              {connection.lastDeliveryAt ? (
                <>
                  {" · Webhook "}
                  <RelativeTime value={connection.lastDeliveryAt} />
                </>
              ) : (
                connection.repositories.length > 0 && " · No webhook deliveries"
              )}
            </span>
            {connection.lastError && (
              <span
                role="alert"
                className="absolute inset-0 truncate text-destructive"
                title={connection.lastError}
              >
                {connection.lastError}
              </span>
            )}
          </p>
        </div>
        <label className="cloud-git-code-access">
          Code access
          <Switch
            checked={connection.codeAccess}
            aria-label="Code access"
            disabled={pending}
            onClick={() =>
              perform(() =>
                call(
                  api.PATCH("/git-connections/{connectionId}", {
                    params: { path: { connectionId: connection.id } },
                    headers: ifMatch(connection.revision),
                    body: { codeAccess: !connection.codeAccess },
                  }),
                ),
              )
            }
          />
        </label>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="cloud-git-status"
              data-state-kind={connection.lastError ? "error" : "connected"}
            >
              <StableText
                value={connection.lastError ? "Error" : "Connected"}
                options={["Connected", "Error"]}
              />
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="cloud-menu cloud-menu-list"
              align="end"
              sideOffset={4}
            >
              {connection.lastError && (
                <DropdownMenu.Label className="max-w-72 px-2 py-1.5 text-xs text-destructive">
                  {connection.lastError}
                </DropdownMenu.Label>
              )}
              {connection.app ? (
                <DropdownMenu.Item className="cloud-menu-item" asChild>
                  <a
                    href={connection.app.configureUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Choose repositories on GitHub
                  </a>
                </DropdownMenu.Item>
              ) : (
                <DropdownMenu.Item
                  className="cloud-menu-item"
                  onSelect={onReconnect}
                >
                  Reconnect
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                className="cloud-menu-item"
                disabled={pending}
                onSelect={() =>
                  perform(() =>
                    call(
                      api.POST("/git-connections/{connectionId}/sync", {
                        params: { path: { connectionId: connection.id } },
                      }),
                    ),
                  )
                }
              >
                Sync now
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="cloud-menu-item"
                data-destructive=""
                onSelect={() => setDisconnecting(true)}
              >
                Disconnect
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </header>
      <ConfirmButton
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title={`Disconnect ${connection.account}`}
        description={
          connection.app
            ? `Its pull requests are unlinked from issues and the GitHub App is uninstalled from ${connection.account}.`
            : `Its pull requests are unlinked from issues and the webhooks machdoch created are removed from ${label}.`
        }
        actionLabel="Disconnect"
        onConfirm={async () => {
          await call(
            api.DELETE("/git-connections/{connectionId}", {
              params: { path: { connectionId: connection.id } },
              headers: ifMatch(connection.revision),
            }),
          );
          await onChanged();
        }}
      />
      <section aria-labelledby={`${heading}-repositories`}>
        <header className="flex items-center justify-between gap-2">
          <h4 id={`${heading}-repositories`} className="text-sm font-medium">
            Repositories
          </h4>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onAddingRepositoryChange(true)}
          >
            Add repository
          </Button>
        </header>
        {connection.repositories.length > 0 && (
          <ul className="cloud-github-repositories">
            {connection.repositories.map((repository) => (
              <li key={repository.id}>
                {repository.private && (
                  <Lock size={13} aria-label="Private" role="img" />
                )}
                <span>{repository.fullName}</span>
                {repository.syncedAt && (
                  <RelativeTime value={repository.syncedAt} />
                )}
                <Select
                  className="cloud-git-repository-team"
                  aria-label={`Team for ${repository.fullName}`}
                  value={repository.teamId ?? ""}
                  disabled={pending}
                  onChange={(event) => {
                    const teamId = event.target.value || null;
                    perform(() =>
                      updateRepository(repository.id, {
                        teamId,
                        issueSync: teamId ? repository.issueSync : false,
                      }),
                    );
                  }}
                >
                  <option value="">No team</option>
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </Select>
                <label className="cloud-git-code-access">
                  Issues
                  <Switch
                    checked={repository.issueSync}
                    aria-label={`Sync issues for ${repository.fullName}`}
                    disabled={pending || !repository.teamId}
                    onClick={() =>
                      perform(() =>
                        updateRepository(repository.id, {
                          teamId: repository.teamId,
                          issueSync: !repository.issueSync,
                        }),
                      )
                    }
                  />
                </label>
                <ConfirmButton
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${repository.fullName}`}
                    >
                      <Trash2 />
                    </Button>
                  }
                  title={`Remove ${repository.fullName}`}
                  description="Its pull requests are unlinked from issues."
                  actionLabel="Remove"
                  onConfirm={async () => {
                    await call(
                      api.DELETE("/git-repositories/{repositoryId}", {
                        params: { path: { repositoryId: repository.id } },
                      }),
                    );
                    await onChanged();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      {withoutWebhook.length > 0 && (
        <details className="cloud-github-webhook">
          <summary>Webhook</summary>
          <p>
            Add this webhook to{" "}
            {withoutWebhook.map((entry) => entry.fullName).join(", ")} with{" "}
            {webhookEvents[connection.provider]}.
          </p>
          <CopyField label="Payload URL" value={connection.webhookUrl} />
          <CopyField
            label="Secret"
            value={connection.webhookSecret}
            monospace
          />
        </details>
      )}
      <GitRepositoryPicker
        connection={connection}
        open={addingRepository}
        onOpenChange={onAddingRepositoryChange}
        onAdded={onChanged}
      />
    </article>
  );
}
