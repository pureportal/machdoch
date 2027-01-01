"use client";

import { gitProviderLabels, type GitProvider } from "@/lib/git-providers";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { GitPullRequestFile } from "@/lib/cloud-git-contract";
import { allPages, api, call } from "@/api/client";
import { LoadPanel } from "@/components/load-panel";

const expandedFileLimit = 3;
const statusLetters: Record<string, string> = {
  added: "A",
  removed: "D",
  renamed: "R",
  copied: "C",
};

function lineKind(line: string): "added" | "removed" | "hunk" | undefined {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "added";
  if (line.startsWith("-")) return "removed";
  return undefined;
}

function Patch({ patch }: { patch: string }) {
  return (
    <pre className="cloud-diff-hunk cloud-file-patch">
      {patch.split("\n").map((line, index) => (
        <span key={index} data-kind={lineKind(line)}>
          {line}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

export function PullRequestFiles({
  pullRequestId,
  url,
  provider,
}: {
  pullRequestId: string;
  url: string;
  provider: GitProvider;
}) {
  const [files, setFiles] = useState<GitPullRequestFile[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError("");
    allPages((cursor) =>
      call(
        api.GET("/pull-requests/{pullRequestId}/files", {
          params: {
            path: { pullRequestId: pullRequestId },
            query: { cursor, limit: 100 },
          },
          signal: abort.signal,
        }),
      ),
    )
      .then((result) => {
        if (!abort.signal.aborted) setFiles(result);
      })
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      });
    return () => abort.abort();
  }, [pullRequestId, attempt]);
  if (!files)
    return (
      <LoadPanel
        label="Loading changed files…"
        error={error}
        onRetry={() => setAttempt(attempt + 1)}
      />
    );
  if (!files.length)
    return <p className="cloud-pull-request-loading">No changed files.</p>;
  return (
    <ul className="cloud-pull-request-files">
      {files.map((file) => (
        <li key={file.filename}>
          <details open={files.length <= expandedFileLimit}>
            <summary>
              <span className="cloud-file-status" data-status={file.status}>
                {statusLetters[file.status] ?? "M"}
              </span>
              <code title={file.filename}>
                {file.previousFilename
                  ? `${file.previousFilename} → ${file.filename}`
                  : file.filename}
              </code>
              <span className="cloud-diff-added">+{file.additions}</span>
              <span className="cloud-diff-removed">−{file.deletions}</span>
            </summary>
            {file.patch ? (
              <Patch patch={file.patch} />
            ) : (
              <a
                className="cloud-file-external"
                href={`${url}/${provider === "gitlab" ? "diffs" : "files"}`}
                target="_blank"
                rel="noreferrer"
              >
                View on {gitProviderLabels[provider]}
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            )}
          </details>
        </li>
      ))}
    </ul>
  );
}
