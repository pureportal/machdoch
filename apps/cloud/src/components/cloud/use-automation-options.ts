"use client";

import { holderCan } from "@/lib/cloud-permissions";
import { useEffect, useState } from "react";
import type { ExecutionProfile } from "@machdoch/fleet-protocol/cloud-execution";
import type { CloudProviderSettings } from "@machdoch/fleet-protocol/cloud-providers";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { CloudDocumentSummary } from "@/lib/cloud-loop-contract";
import type { GitRepositoryOption } from "@/lib/cloud-git-contract";
import { allPages, api as cloudApi, call, type CloudLabel } from "@/api/client";
import { teamLabels } from "./team-labels";
import type { CloudProduct } from "@/lib/cloud-release-contract";
import { api } from "@machdoch/product-ui/fleet-api";
import { canOpenSessions } from "@/lib/fleet-session-routing";
import type { FleetStatus } from "@/lib/fleet-status";
import { cloudRequest } from "./api-client";

export interface AgentModelOption {
  providerId: string;
  model: string;
  label: string;
}

export interface ClientTarget {
  instanceId: string;
  device: string;
  workspace: string;
  label: string;
}

export interface AutomationOptions {
  automations: { id: string; name: string; teamId: string }[];
  clients: ClientTarget[];
  documents: CloudDocumentSummary[];
  labels: CloudLabel[];
  models: AgentModelOption[];
  profiles: ExecutionProfile[];
  products: CloudProduct[];
  repositories: GitRepositoryOption[];
  loaded: boolean;
  error: string;
}

export function useAutomationOptions(
  workspace: CloudWorkspace,
): AutomationOptions {
  const [options, setOptions] = useState<AutomationOptions>({
    automations: [],
    clients: [],
    documents: [],
    labels: [],
    models: [],
    profiles: [],
    products: [],
    repositories: [],
    loaded: false,
    error: "",
  });
  const teamIds = workspace.teams.map((team) => team.id).join(",");
  const administrator = holderCan(workspace.actor, "ai.tasks");
  const releases = holderCan(workspace.actor, "releases.view");
  const git = workspace.gitProviders.length > 0;
  useEffect(() => {
    const abort = new AbortController();
    const signal = abort.signal;
    Promise.all([
      Promise.all(
        teamIds
          .split(",")
          .filter(Boolean)
          .map((teamId) => teamLabels(teamId, signal)),
      ),
      cloudRequest<CloudProviderSettings>("ai-providers", { signal }),
      cloudRequest<{ profiles: ExecutionProfile[] }>("execution-profiles", {
        signal,
      }),
      releases
        ? allPages((cursor) =>
            call(
              cloudApi.GET("/products", {
                params: { query: { cursor, limit: 100 } },
                signal,
              }),
            ),
          )
        : Promise.resolve([]),
      administrator
        ? api<FleetStatus>("/api/fleet/status", { signal })
        : Promise.resolve(null),
      git
        ? allPages((cursor) =>
            call(
              cloudApi.GET("/git-repositories", {
                params: { query: { cursor, limit: 100 } },
                signal,
              }),
            ),
          )
        : Promise.resolve([]),
      allPages((cursor) =>
        call(
          cloudApi.GET("/automations", {
            params: { query: { cursor, limit: 100 } },
            signal,
          }),
        ),
      ),
      allPages((cursor) =>
        call(
          cloudApi.GET("/documents", {
            params: { query: { cursor, limit: 100 } },
            signal,
          }),
        ),
      ),
    ])
      .then(
        ([
          labels,
          providers,
          profiles,
          products,
          fleet,
          repositories,
          automations,
          documents,
        ]) =>
          setOptions({
            automations: automations.map(({ id, name, teamId }) => ({
              id,
              name,
              teamId,
            })),
            clients: (fleet?.devices ?? [])
              .filter(canOpenSessions)
              .flatMap((device) =>
                device.workspaces.map((entry) => ({
                  instanceId: device.instanceId,
                  device: device.displayName,
                  workspace: entry.root,
                  label: `${device.displayName} · ${entry.label}`,
                })),
              ),
            documents,
            labels: labels.flat().filter((label) => !label.archived),
            models: providers.providers
              .filter((provider) => provider.enabled)
              .flatMap((provider) =>
                provider.models.map((model) => ({
                  providerId: provider.id,
                  model,
                  label: `${provider.name} · ${model}`,
                })),
              ),
            profiles: profiles.profiles.filter((profile) => profile.enabled),
            products,
            repositories,
            loaded: true,
            error: "",
          }),
      )
      .catch((reason: Error) => {
        if (signal.aborted) return;
        setOptions((current) => ({
          ...current,
          loaded: true,
          error: reason.message,
        }));
      });
    return () => abort.abort();
  }, [teamIds, administrator, releases, git]);
  return options;
}
