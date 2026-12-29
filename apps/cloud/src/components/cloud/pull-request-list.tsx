"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { GitPullRequest } from "lucide-react";
import type { CloudPullRequestList } from "@/lib/cloud-git-contract";
import { pullRequestStages, type PullRequestStage } from "@/lib/git-automation";
import { Select } from "@/components/ui/select";
import { useAgentPageEntity } from "./agent/agent-shell";
import { allPages, api, call } from "@/api/client";
import { IntentLink } from "./intent-link";
import { PageHeader } from "./page-header";
import { PullRequestRow } from "./pull-request-row";
import {
  PullRequestStageIcon,
  pullRequestStageLabels,
} from "./pull-request-state";
import { SearchField } from "./search-field";
import { ViewTabs } from "./view-tabs";

const pollMs = 30_000;
const openStages: PullRequestStage[] = [
  "attention",
  "ready",
  "review",
  "draft",
];
const allRepositories = "";

type Scope = "open" | PullRequestStage;

function scopeFrom(value: string | null): Scope {
  return pullRequestStages.find((stage) => stage === value) ?? "open";
}

export function PullRequestList({
  initial,
  manageGit,
}: {
  initial: CloudPullRequestList;
  manageGit: boolean;
}) {
  const search = useSearchParams();
  const scope = scopeFrom(search.get("stage"));
  const [data, setData] = useState(initial);
  const [repository, setRepository] = useState(allRepositories);
  const [author, setAuthor] = useState(allRepositories);
  const [query, setQuery] = useState("");
  const load = useCallback(
    (signal?: AbortSignal) =>
      allPages((cursor) =>
        call(
          api.GET("/pull-requests", {
            params: { query: { cursor, limit: 100 } },
            signal,
          }),
        ),
      )
        .then((pullRequests) => {
          if (!signal?.aborted)
            setData((current) => ({ ...current, pullRequests }));
        })
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    const abort = new AbortController();
    const stop = pollWhileVisible(() => load(abort.signal), pollMs, {
      immediate: false,
    });
    return () => {
      abort.abort();
      stop();
    };
  }, [load]);
  const repositories = [
    ...new Set(data.pullRequests.map((entry) => entry.pullRequest.repository)),
  ].sort();
  const selectedRepository = data.pullRequests.find(
    (entry) => entry.pullRequest.repository === repository,
  )?.pullRequest;
  useAgentPageEntity(
    selectedRepository
      ? {
          kind: "repository",
          id: selectedRepository.repositoryId,
          label: selectedRepository.repository,
          title: null,
        }
      : null,
  );
  const authors = [
    ...new Set(
      data.pullRequests.flatMap((entry) =>
        entry.pullRequest.author ? [entry.pullRequest.author] : [],
      ),
    ),
  ].sort((left, right) => left.localeCompare(right));
  const needle = query.trim().toLowerCase();
  const inRepository = data.pullRequests.filter(
    ({ pullRequest, issues }) =>
      (repository === allRepositories ||
        pullRequest.repository === repository) &&
      (author === allRepositories || pullRequest.author === author) &&
      (!needle ||
        pullRequest.title.toLowerCase().includes(needle) ||
        pullRequest.headRef.toLowerCase().includes(needle) ||
        String(pullRequest.number) === needle.replace(/^#/u, "") ||
        issues.some((issue) =>
          issue.identifier.toLowerCase().includes(needle),
        )),
  );
  const counts = Object.fromEntries(
    pullRequestStages.map((stage) => [
      stage,
      inRepository.filter((entry) => entry.pullRequest.stage === stage).length,
    ]),
  ) as Record<PullRequestStage, number>;
  const stages = scope === "open" ? openStages : [scope];
  const groups = stages
    .map((stage) => ({
      stage,
      entries: inRepository.filter(
        (entry) => entry.pullRequest.stage === stage,
      ),
    }))
    .filter((group) => group.entries.length);
  const openCount = openStages.reduce((sum, stage) => sum + counts[stage], 0);
  const tabs = [
    {
      id: "open",
      label: "Open",
      count: openCount,
      href: "/cloud/pull-requests",
    },
    ...pullRequestStages
      .filter((stage) => stage !== "closed" || counts.closed > 0)
      .map((stage) => ({
        id: stage,
        label: pullRequestStageLabels[stage],
        count: counts[stage],
        href: `/cloud/pull-requests?stage=${stage}`,
      })),
  ];
  return (
    <>
      <PageHeader title="Pull requests" />
      {!data.connected ? (
        <div className="cloud-empty">
          <GitPullRequest aria-hidden="true" />
          {manageGit ? (
            <p>
              <IntentLink href="/cloud/settings/git">
                Connect GitHub or GitLab
              </IntentLink>{" "}
              to follow pull requests.
            </p>
          ) : (
            <p>No Git provider is connected.</p>
          )}
        </div>
      ) : (
        <>
          <div className="cloud-toolbar">
            <ViewTabs label="Pull request stages" tabs={tabs} current={scope} />
            <div className="cloud-toolbar-end">
              <SearchField
                label="Search pull requests"
                value={query}
                onChange={setQuery}
              />
              {authors.length > 1 && (
                <Select
                  aria-label="Author"
                  value={author}
                  onChange={(event) => setAuthor(event.target.value)}
                >
                  <option value={allRepositories}>All authors</option>
                  {authors.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </Select>
              )}
              {repositories.length > 1 && (
                <Select
                  aria-label="Repository"
                  value={repository}
                  onChange={(event) => setRepository(event.target.value)}
                >
                  <option value={allRepositories}>All repositories</option>
                  {repositories.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>
          {!groups.length ? (
            <div className="cloud-empty">
              <GitPullRequest aria-hidden="true" />
              <p>No pull requests.</p>
            </div>
          ) : (
            groups.map((group) => (
              <section
                key={group.stage}
                className="cloud-pull-request-group"
                aria-label={pullRequestStageLabels[group.stage]}
              >
                {scope === "open" && (
                  <h2>
                    <PullRequestStageIcon stage={group.stage} label="" />
                    {pullRequestStageLabels[group.stage]}
                    <span className="cloud-tab-count">
                      {group.entries.length}
                    </span>
                  </h2>
                )}
                <ul>
                  {group.entries.map((entry) => (
                    <PullRequestRow key={entry.pullRequest.id} entry={entry} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </>
  );
}
