"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, GitCommitHorizontal } from "lucide-react";
import type {
  CloudIssueGitActivity,
  CloudPullRequest,
  GitIssueCommit,
  GitPullRequestFile,
} from "@/lib/cloud-git-contract";
import { allPages, api, call } from "@/api/client";
import { IntentLink } from "./intent-link";
import {
  PullRequestStageIcon,
  pullRequestStageLabels,
} from "./pull-request-state";

const pollMs = 30_000;
const shownFiles = 8;

function ChangedFiles({ pullRequest }: { pullRequest: CloudPullRequest }) {
  const [files, setFiles] = useState<GitPullRequestFile[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    allPages((cursor) =>
      call(
        api.GET("/pull-requests/{pullRequestId}/files", {
          params: {
            path: { pullRequestId: pullRequest.id },
            query: { cursor, limit: 100 },
          },
          signal: abort.signal,
        }),
      ),
    )
      .then(setFiles)
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      });
    return () => abort.abort();
  }, [pullRequest.id, pullRequest.headSha]);
  if (error) return <p className="cloud-aside-changes-note">{error}</p>;
  if (!files) return <p className="cloud-aside-changes-note">Loading…</p>;
  const href = `/cloud/pull-requests/${pullRequest.id}?tab=files`;
  return (
    <ul className="cloud-aside-changes">
      {files.slice(0, shownFiles).map((file) => (
        <li key={file.filename}>
          <IntentLink href={href} title={file.filename}>
            <code>{file.filename.split("/").at(-1)}</code>
            <span className="cloud-diff-added">+{file.additions}</span>
            <span className="cloud-diff-removed">−{file.deletions}</span>
          </IntentLink>
        </li>
      ))}
      {files.length > shownFiles && (
        <li>
          <IntentLink href={href} className="cloud-aside-more">
            {files.length - shownFiles} more files
          </IntentLink>
        </li>
      )}
    </ul>
  );
}

function PullRequestItem({ pullRequest }: { pullRequest: CloudPullRequest }) {
  const [expanded, setExpanded] = useState(false);
  const changed = pullRequest.additions + pullRequest.deletions > 0;
  return (
    <li>
      <div className="cloud-aside-pull-request">
        <IntentLink
          href={`/cloud/pull-requests/${pullRequest.id}`}
          title={`${pullRequest.repository}#${pullRequest.number}: ${pullRequestStageLabels[pullRequest.stage]}`}
        >
          <PullRequestStageIcon stage={pullRequest.stage} />
          <span className="cloud-aside-pull-request-title">
            {pullRequest.title}
          </span>
          <span className="cloud-aside-pull-request-number">
            #{pullRequest.number}
          </span>
        </IntentLink>
        {changed && (
          <button
            type="button"
            className="cloud-aside-diffstat"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronRight size={12} aria-hidden="true" />
            <span className="sr-only">Changes in #{pullRequest.number}: </span>
            <span className="cloud-diff-added">+{pullRequest.additions}</span>
            <span className="cloud-diff-removed">−{pullRequest.deletions}</span>
            <span>
              {pullRequest.changedFiles}{" "}
              {pullRequest.changedFiles === 1 ? "file" : "files"}
            </span>
          </button>
        )}
      </div>
      {expanded && <ChangedFiles pullRequest={pullRequest} />}
    </li>
  );
}

export function IssuePullRequests({ issueId }: { issueId: string }) {
  const [activity, setActivity] = useState<CloudIssueGitActivity>({
    pullRequests: [],
    commits: [],
  });
  const load = useCallback(
    (signal?: AbortSignal) =>
      call(
        api.GET("/issues/{issueId}/git-activity", {
          params: { path: { issueId } },
          signal,
        }),
      )
        .then((result) => {
          if (!signal?.aborted) setActivity(result);
        })
        .catch(() => undefined),
    [issueId],
  );
  useEffect(() => {
    const abort = new AbortController();
    const stop = pollWhileVisible(() => load(abort.signal), pollMs);
    return () => {
      abort.abort();
      stop();
    };
  }, [load]);
  const { pullRequests, commits } = activity;
  return (
    <>
      {pullRequests.length > 0 && (
        <section className="cloud-aside-section" aria-label="Pull requests">
          <header>
            <h2>Pull requests</h2>
          </header>
          <ul className="cloud-aside-pull-requests">
            {pullRequests.map((pullRequest) => (
              <PullRequestItem key={pullRequest.id} pullRequest={pullRequest} />
            ))}
          </ul>
        </section>
      )}
      {commits.length > 0 && (
        <section className="cloud-aside-section" aria-label="Commits">
          <header>
            <h2>Commits</h2>
          </header>
          <ul className="cloud-aside-commits">
            {commits.map((commit) => (
              <CommitItem
                key={`${commit.repository}:${commit.sha}`}
                commit={commit}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function CommitItem({ commit }: { commit: GitIssueCommit }) {
  const summary = commit.message.split("\n", 1)[0];
  const label = (
    <>
      <GitCommitHorizontal size={14} aria-hidden="true" />
      <span className="cloud-aside-commit-message">{summary}</span>
      <code>{commit.sha.slice(0, 7)}</code>
    </>
  );
  return (
    <li title={`${commit.repository} · ${commit.author}`}>
      {commit.url ? (
        <a href={commit.url} target="_blank" rel="noreferrer">
          {label}
        </a>
      ) : (
        <span>{label}</span>
      )}
    </li>
  );
}
