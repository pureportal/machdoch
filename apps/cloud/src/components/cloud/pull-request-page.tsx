"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useCallback, useEffect, useState } from "react";
import type {
  CloudPullRequest,
  CloudPullRequestDetails,
} from "@/lib/cloud-git-contract";
import { pullRequestHeader } from "@/lib/pull-request-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgentPageEntity } from "./agent/agent-shell";
import { api, call } from "@/api/client";
import { LoadPanel } from "@/components/load-panel";
import { PullRequestActions } from "./pull-request-actions";
import { PullRequestComposer } from "./pull-request-composer";
import { PullRequestFiles } from "./pull-request-files";
import { PullRequestGuide, useReviewGuide } from "./pull-request-guide";
import { PullRequestHeader } from "./pull-request-header";
import { PullRequestOverview } from "./pull-request-overview";
import { PullRequestTimeline } from "./pull-request-timeline";
import { RelativeTime } from "./relative-time";
import { ErrorToast } from "./toast";

const pollMs = 30_000;
const pullRequestTabs = [
  "conversation",
  "walkthrough",
  "commits",
  "files",
] as const;
type PullRequestTab = (typeof pullRequestTabs)[number];

export function PullRequestPage({
  initial,
  initialTab,
  launch,
}: {
  initial: CloudPullRequest;
  initialTab: string | null;
  launch: boolean;
}) {
  const [details, setDetails] = useState<CloudPullRequestDetails | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<PullRequestTab>(
    pullRequestTabs.find((entry) => entry === initialTab) ?? "conversation",
  );
  const id = initial.id;
  useAgentPageEntity({
    kind: "pull_request",
    id,
    label: `${initial.repository}#${initial.number}`,
    title: initial.title,
  });
  const load = useCallback(
    (signal?: AbortSignal) =>
      call(
        api.GET("/pull-requests/{pullRequestId}", {
          params: { path: { pullRequestId: id } },
          signal,
        }),
      )
        .then((value) => {
          if (!signal?.aborted) {
            setDetails(value);
            setError("");
          }
        })
        .catch((reason: Error) => {
          if (!signal?.aborted) setError(reason.message);
        }),
    [id],
  );
  useEffect(() => {
    const abort = new AbortController();
    const stop = pollWhileVisible(() => load(abort.signal), pollMs);
    return () => {
      abort.abort();
      stop();
    };
  }, [load]);
  const pullRequest = details?.pullRequest ?? initial;
  const guide = useReviewGuide(id, pullRequest.headSha);
  const showGuide =
    guide.settled &&
    (!guide.state || guide.state.enabled || guide.state.guide !== null);
  const activeTab = tab === "walkthrough" && !showGuide ? "conversation" : tab;
  const settled = guide.settled ? details : null;
  return (
    <>
      <PullRequestHeader
        pullRequest={pullRequest}
        summary={settled && pullRequestHeader(settled)}
      />
      <ErrorToast message={details ? error : null} />
      {!settled ? (
        <LoadPanel
          label="Loading pull request…"
          error={details ? null : error}
          onRetry={() => {
            setError("");
            void load();
          }}
        />
      ) : (
        <div className="cloud-pull-request-page">
          <Tabs
            value={activeTab}
            onValueChange={(value) => setTab(value as PullRequestTab)}
            className="cloud-pull-request-main"
          >
            <TabsList aria-label="Pull request">
              <TabsTrigger value="conversation">
                Conversation
                <span className="cloud-tab-count">
                  {settled.conversation.length + settled.comments.length}
                </span>
              </TabsTrigger>
              {showGuide && (
                <TabsTrigger value="walkthrough">Walkthrough</TabsTrigger>
              )}
              <TabsTrigger value="commits">
                Commits
                <span className="cloud-tab-count">
                  {settled.commits.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="files">
                Files
                <span className="cloud-tab-count">
                  {pullRequest.changedFiles}
                </span>
                {pullRequest.additions + pullRequest.deletions > 0 && (
                  <span className="cloud-pull-request-diffstat">
                    <span className="cloud-diff-added">
                      +{pullRequest.additions}
                    </span>
                    <span className="cloud-diff-removed">
                      −{pullRequest.deletions}
                    </span>
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="conversation">
              <PullRequestTimeline details={settled} />
              {settled.canMerge && settled.actingAs && (
                <PullRequestComposer
                  pullRequestId={pullRequest.id}
                  actingAs={settled.actingAs}
                  onPosted={() => void load()}
                />
              )}
            </TabsContent>
            {showGuide && (
              <TabsContent value="walkthrough">
                <PullRequestGuide
                  pullRequestId={pullRequest.id}
                  handle={guide}
                />
              </TabsContent>
            )}
            <TabsContent value="commits">
              {!settled.commits.length ? (
                <p className="cloud-pull-request-muted">No commits.</p>
              ) : (
                <ol className="cloud-pull-request-commits">
                  {settled.commits.map((commit) => (
                    <li key={commit.sha}>
                      <span className="cloud-commit-message">
                        {commit.message.split("\n", 1)[0]}
                      </span>
                      <span className="cloud-pull-request-muted">
                        {commit.author}
                      </span>
                      {commit.committedAt && (
                        <RelativeTime value={commit.committedAt} />
                      )}
                      {commit.url ? (
                        <a href={commit.url} target="_blank" rel="noreferrer">
                          <code>{commit.sha.slice(0, 7)}</code>
                        </a>
                      ) : (
                        <code>{commit.sha.slice(0, 7)}</code>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </TabsContent>
            <TabsContent value="files">
              <PullRequestFiles
                pullRequestId={pullRequest.id}
                url={pullRequest.url}
                provider={pullRequest.provider}
              />
            </TabsContent>
          </Tabs>
          <aside className="cloud-pull-request-aside" aria-label="Details">
            <PullRequestOverview
              details={settled}
              onUpdated={() => void load()}
              actions={
                <PullRequestActions
                  details={settled}
                  launch={launch}
                  onFinished={(merged) =>
                    setDetails({
                      ...settled,
                      pullRequest: merged,
                      canMerge: false,
                    })
                  }
                  onUpdated={() => void load()}
                  onRetargeted={(retargeted) =>
                    setDetails({ ...settled, pullRequest: retargeted })
                  }
                />
              }
            />
          </aside>
        </div>
      )}
    </>
  );
}
