"use client";

import { useRouter } from "next/navigation";
import { Plus, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { GitRepositoryOption } from "@/lib/cloud-git-contract";
import { holderCan } from "@/lib/cloud-permissions";
import {
  pipelineSourceLabels,
  type PipelineSummary,
} from "@/lib/cloud-release-pipeline-contract";
import { allPages, api, call } from "@/api/client";
import { IntentLink } from "./intent-link";
import { PageHeader } from "./page-header";
import { PipelineFormDialog } from "./pipeline-form-dialog";
import { PipelineWebhookDialog } from "./pipeline-webhook-dialog";
import { RelativeTime } from "./relative-time";
import { SearchField } from "./search-field";
import { useToast } from "./toast";
import { UpgradeLink } from "./upgrade-link";
import { ViewTabs } from "./view-tabs";

const stateTabs = [
  { id: "active", label: "Active" },
  { id: "archived", label: "Archived" },
];

export function PipelineList({
  workspace,
  repositories,
  initial,
}: {
  workspace: CloudWorkspace;
  repositories: GitRepositoryOption[];
  initial: PipelineSummary[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [pipelines, setPipelines] = useState(initial);
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ id: string; token: string } | null>(
    null,
  );
  const canWrite = holderCan(workspace.actor, "releases.edit");
  useEffect(() => {
    if (!query && !archived) {
      setPipelines(initial);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      allPages((cursor) =>
        call(
          api.GET("/release-pipelines", {
            params: {
              query: {
                query,
                archived: archived ? "true" : "false",
                cursor,
                limit: 100,
              },
            },
            signal: controller.signal,
          }),
        ),
      )
        .then(setPipelines)
        .catch((reason: Error) => {
          if (!controller.signal.aborted) toast(reason.message, "error");
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, archived, initial, toast]);
  return (
    <>
      <PageHeader
        title="Pipelines"
        back={{ href: "/cloud/releases", label: "Releases" }}
      >
        {canWrite &&
          (workspace.plan.features.includes("releases") ? (
            <Button data-create="" onClick={() => setCreating(true)}>
              <Plus />
              New pipeline
            </Button>
          ) : (
            <UpgradeLink actor={workspace.actor} />
          ))}
      </PageHeader>
      <div className="cloud-toolbar">
        <ViewTabs
          label="State"
          tabs={stateTabs}
          current={archived ? "archived" : "active"}
          onSelect={(id) => setArchived(id === "archived")}
        />
        <div className="cloud-toolbar-end">
          <SearchField
            label="Search pipelines"
            value={query}
            onChange={setQuery}
          />
        </div>
      </div>
      {!pipelines.length ? (
        <div className="cloud-empty">
          <Workflow aria-hidden="true" />
          <p>
            {query || archived ? "No matching pipelines." : "No pipelines yet."}
          </p>
        </div>
      ) : (
        <div className="cloud-table-scroll">
          <table className="cloud-pipeline-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Teams</th>
                <th scope="col">Type</th>
                <th scope="col">Source</th>
                <th scope="col">Environments</th>
                <th scope="col">Releases</th>
                <th scope="col">Latest release</th>
              </tr>
            </thead>
            <tbody>
              {pipelines.map((pipeline) => (
                <tr key={pipeline.id}>
                  <th scope="row">
                    <IntentLink
                      href={`/cloud/releases/pipelines/${pipeline.id}`}
                      data-list-item=""
                    >
                      {pipeline.name}
                    </IntentLink>
                    {pipeline.repository && <span>{pipeline.repository}</span>}
                  </th>
                  <td>{pipeline.teams.map((team) => team.key).join(", ")}</td>
                  <td>
                    {pipeline.type === "continuous"
                      ? "Continuous"
                      : "Scheduled"}
                  </td>
                  <td>{pipelineSourceLabels[pipeline.source]}</td>
                  <td>{pipeline.environments.join(" → ")}</td>
                  <td>{pipeline.releaseCount}</td>
                  <td>
                    {pipeline.latestRelease ? (
                      <IntentLink
                        href={`/cloud/releases/pipelines/${pipeline.id}/${pipeline.latestRelease.id}`}
                      >
                        {pipeline.latestRelease.version} ·{" "}
                        {pipeline.latestRelease.environment} ·{" "}
                        <RelativeTime
                          value={pipeline.latestRelease.deployedAt}
                          compact
                        />
                      </IntentLink>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <PipelineFormDialog
          workspace={workspace}
          repositories={repositories}
          pipeline={null}
          onClose={() => setCreating(false)}
          onSaved={(result) => {
            if (result.webhookToken)
              setCreated({ id: result.id, token: result.webhookToken });
            else router.push(`/cloud/releases/pipelines/${result.id}`);
            router.refresh();
          }}
        />
      )}
      {created && (
        <PipelineWebhookDialog
          token={created.token}
          onClose={() => {
            router.push(`/cloud/releases/pipelines/${created.id}`);
            setCreated(null);
          }}
        />
      )}
    </>
  );
}
