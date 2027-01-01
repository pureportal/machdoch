"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ArtifactPreview,
  TaskArtifact,
} from "@machdoch/fleet-protocol/cloud-artifacts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatBytes } from "@/lib/cloud-attachment-contract";
import { api, call } from "@/api/client";
import { useToast } from "./toast";

export function TaskFiles({
  runId,
  files,
  candidateCommit,
}: {
  runId: string;
  files: TaskArtifact[];
  candidateCommit: string | null;
}) {
  const toast = useToast();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    file: TaskArtifact;
    content: ArtifactPreview;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  if (!files.length) return null;
  function openPreview(file: TaskArtifact) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoadingId(file.id);
    void call(
      api.GET("/runs/{runId}/artifact-previews/{artifactId}", {
        params: { path: { runId, artifactId: file.id } },
        signal: controller.signal,
      }),
    )
      .then((content) => {
        if (!controller.signal.aborted) setPreview({ file, content });
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) toast(reason.message, "error");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingId(null);
      });
  }
  const download = (file: TaskArtifact) =>
    `/api/v1/runs/${runId}/artifacts/${file.id}`;
  const selectedCommit =
    candidateCommit ??
    files.findLast((file) => file.candidateCommit !== null)?.candidateCommit ??
    null;
  const currentFiles = files.filter(
    (file) =>
      file.candidateCommit === null || file.candidateCommit === selectedCommit,
  );
  const previousCommits = [
    ...new Set(
      files.flatMap((file) =>
        file.candidateCommit && file.candidateCommit !== selectedCommit
          ? [file.candidateCommit]
          : [],
      ),
    ),
  ];
  const rows = (items: TaskArtifact[]) => (
    <ul className="grid gap-3">
      {items.map((file) => (
        <li
          key={file.id}
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-3 last:border-0 last:pb-0"
        >
          <div className="min-w-0 flex-1">
            <span className="break-words">{file.name}</span>
            <span className="ml-3 text-sm text-muted-foreground">
              {formatBytes(file.byteLength)}
            </span>
          </div>
          <div className="flex gap-2">
            {file.kind !== "candidate" && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Preview ${file.name}`}
                aria-busy={loadingId === file.id}
                onClick={(event) => {
                  returnFocus.current = event.currentTarget;
                  openPreview(file);
                }}
              >
                Preview
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <a
                href={download(file)}
                download
                aria-label={`Download ${file.name}`}
              >
                Download
              </a>
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="cloud-card">
      <h2 ref={heading} tabIndex={-1}>
        Files
      </h2>
      {rows(currentFiles)}
      {previousCommits.length > 0 && (
        <details className="mt-4">
          <summary>Earlier candidates</summary>
          <div className="mt-4 grid gap-4">
            {previousCommits.map((commit) => (
              <div key={commit}>
                <h3 className="mb-3 font-mono text-xs">
                  Commit {commit.slice(0, 12)}
                </h3>
                {rows(files.filter((file) => file.candidateCommit === commit))}
              </div>
            ))}
          </div>
        </details>
      )}
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent
          size="xl"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (returnFocus.current?.isConnected) {
              event.preventDefault();
              returnFocus.current.focus();
            } else if (heading.current) {
              event.preventDefault();
              heading.current.focus();
            }
          }}
        >
          <DialogTitle>{preview?.file.name}</DialogTitle>
          {preview && (
            <>
              <pre
                className="max-h-[60dvh] min-w-0 overflow-auto rounded border border-border p-3 text-xs"
                tabIndex={0}
              >
                {preview.content.text}
              </pre>
              {preview.content.truncated && (
                <p className="text-sm text-muted-foreground">
                  Preview shortened. Download the full file.
                </p>
              )}
              <Button variant="outline" asChild>
                <a href={download(preview.file)} download>
                  Download file
                </a>
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
