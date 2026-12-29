"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  CheckCheck,
  GitPullRequest,
  Inbox as InboxIcon,
  Plug,
  Repeat,
  X,
} from "lucide-react";
import { MarkdownContent } from "@machdoch/client-ui/conversation/markdown-content";
import type { CloudIssue } from "@/lib/cloud-contract";
import type { InboxEntry, InboxUpdate } from "@/lib/cloud-inbox-contract";
import {
  describeInboxEntry,
  inboxEntryPath,
  loopInboxKinds,
} from "@/lib/inbox-entries";
import { Button } from "@/components/ui/button";
import { readIssue } from "@/api/issues";
import { allPages, api, call } from "@/api/client";
import { inboxChangedEvent } from "./events";
import { IntentLink } from "./intent-link";
import { IssuePriority } from "./issue-priority";
import { priorityNames } from "./issue-properties";
import { useShortcuts } from "./keyboard/shortcut-provider";
import { useSelectableList } from "./keyboard/use-selectable-list";
import { PersonAvatar } from "./person-avatar";
import { RelativeTime } from "./relative-time";
import { SplitView } from "./split-view";
import { TaskState } from "./task-state";
import { useToast } from "./toast";
import { ViewTabs } from "./view-tabs";

const pollMs = 20_000;
const priorityKinds: InboxEntry["kind"][] = [
  "assigned",
  "mentioned",
  "loop_input",
  "loop_approval",
  "sla_breached",
  "project_update_due",
  "connected_app",
];
type InboxTab = "priority" | "other";

function IssuePreview({ entry }: { entry: InboxEntry }) {
  const [issue, setIssue] = useState<CloudIssue | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!entry.issueId) return;
    const abort = new AbortController();
    setIssue(null);
    setError("");
    void readIssue(entry.issueId, abort.signal)
      .then(setIssue)
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      });
    return () => abort.abort();
  }, [entry.issueId]);
  return (
    <article className="cloud-inbox-preview">
      <header>
        <span className="cloud-issue-key">
          {entry.issueIdentifier ??
            (entry.projectId
              ? "Project"
              : entry.connectionId
                ? "Connected app"
                : loopInboxKinds.includes(entry.kind)
                  ? "Automation"
                  : "AI task")}
        </span>
        <Button asChild variant="ghost" size="sm">
          <IntentLink href={inboxEntryPath(entry)}>
            Open
            <ArrowUpRight />
          </IntentLink>
        </Button>
      </header>
      <h2>
        {entry.issueTitle ?? entry.projectName ?? entry.runTitle ?? entry.actor}
      </h2>
      <p className="cloud-inbox-preview-event">
        <PersonAvatar name={entry.actor ?? "?"} className="cloud-avatar-tiny" />
        {describeInboxEntry(entry)}
        <RelativeTime value={entry.createdAt} />
      </p>
      {issue && (
        <>
          <div className="cloud-inbox-preview-properties">
            <span className="cloud-state" data-state={issue.state}>
              {issue.statusName}
            </span>
            <span>
              <IssuePriority priority={issue.priority} compact />
              {priorityNames[issue.priority]}
            </span>
            {issue.estimate && <span>{issue.estimate} points</span>}
          </div>
          {issue.description && (
            <MarkdownContent
              className="cloud-inbox-preview-description"
              content={issue.description}
            />
          )}
        </>
      )}
      {entry.runState && <TaskState state={entry.runState} />}
      {error && (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      )}
    </article>
  );
}

export function Inbox({ initial }: { initial: InboxEntry[] }) {
  const router = useRouter();
  const toast = useToast();
  const [entries, setEntries] = useState(initial);
  const [tab, setTab] = useState<InboxTab>("priority");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const latest = useRef(entries);
  latest.current = entries;
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setEntries(
      await allPages((cursor) =>
        call(
          api.GET("/notifications", { params: { query: { cursor } }, signal }),
        ),
      ),
    );
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    const stop = pollWhileVisible(
      () => refresh(abort.signal).catch(() => undefined),
      pollMs,
      { immediate: false },
    );
    return () => {
      abort.abort();
      stop();
    };
  }, [refresh]);
  const update = useCallback(
    (
      input: InboxUpdate,
      optimistic: (entries: InboxEntry[]) => InboxEntry[],
    ) => {
      const previous = latest.current;
      setEntries(optimistic(previous));
      void call(
        input.kind === "read"
          ? api.POST("/notifications/mark-read", {
              body: { ids: input.ids, read: input.read },
            })
          : input.kind === "dismiss"
            ? api.POST("/notifications/dismiss", { body: { ids: input.ids } })
            : api.POST("/notifications/mark-all-read", { body: {} }),
      )
        .then(() => window.dispatchEvent(new Event(inboxChangedEvent)))
        .catch((reason: Error) => {
          setEntries(previous);
          toast(reason.message, "error");
        });
    },
    [toast],
  );
  const inTab = (entry: InboxEntry) =>
    priorityKinds.includes(entry.kind) === (tab === "priority");
  const visible = entries.filter(inTab);
  const selected = visible.find((entry) => entry.id === selectedId) ?? null;
  const unreadIn = (target: InboxTab) =>
    entries.filter(
      (entry) =>
        !entry.read &&
        priorityKinds.includes(entry.kind) === (target === "priority"),
    ).length;
  const select = useCallback(
    (entry: InboxEntry) => {
      setSelectedId(entry.id);
      if (!entry.read)
        update({ kind: "read", ids: [entry.id], read: true }, (current) =>
          current.map((item) =>
            item.id === entry.id ? { ...item, read: true } : item,
          ),
        );
    },
    [update],
  );
  const dismiss = useCallback(
    (entry: InboxEntry) =>
      update({ kind: "dismiss", ids: [entry.id] }, (current) =>
        current.filter((item) => item.id !== entry.id),
      ),
    [update],
  );
  const list = useSelectableList(visible, selectedId, select);
  useShortcuts(
    selected
      ? [
          {
            keys: ["o"],
            label: "Open notification",
            group: "This page",
            run: () => router.push(inboxEntryPath(selected)),
          },
          {
            keys: ["e"],
            label: "Dismiss notification",
            group: "This page",
            run: () => {
              const index = visible.indexOf(selected);
              const next = visible[index + 1] ?? visible[index - 1];
              dismiss(selected);
              setSelectedId(next?.id ?? null);
            },
          },
        ]
      : [],
  );
  const unread = entries.filter((entry) => !entry.read).length;
  return (
    <SplitView
      listLabel="Inbox"
      detailLabel="Notification"
      open={selected !== null}
      onClose={() => setSelectedId(null)}
      list={
        <>
          <header className="cloud-inbox-header">
            <h1>Inbox</h1>
            {unread > 0 && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Mark all read"
                onClick={() =>
                  update({ kind: "read-all" }, (current) =>
                    current.map((entry) => ({ ...entry, read: true })),
                  )
                }
              >
                <CheckCheck />
              </Button>
            )}
          </header>
          <ViewTabs
            label="Inbox views"
            current={tab}
            tabs={[
              {
                id: "priority",
                label: "Priority",
                count: unreadIn("priority"),
              },
              { id: "other", label: "Other", count: unreadIn("other") },
            ]}
            onSelect={(id) => {
              setTab(id);
              setSelectedId(null);
            }}
          />
          {!visible.length ? (
            <div className="cloud-inbox-empty">
              <InboxIcon aria-hidden="true" />
              <p>You’re all caught up.</p>
            </div>
          ) : (
            <ul ref={list} className="cloud-inbox-list">
              {visible.map((entry) => (
                <li
                  key={entry.id}
                  data-unread={!entry.read || undefined}
                  aria-current={entry.id === selectedId || undefined}
                >
                  <button
                    type="button"
                    className="cloud-inbox-entry"
                    data-item={entry.id}
                    onClick={() => select(entry)}
                  >
                    {entry.kind === "task_finished" ? (
                      <span className="cloud-icon-tile cloud-inbox-icon">
                        <Bot size={14} aria-hidden="true" />
                      </span>
                    ) : entry.kind === "pull_request" ? (
                      <span className="cloud-icon-tile cloud-inbox-icon">
                        <GitPullRequest size={14} aria-hidden="true" />
                      </span>
                    ) : loopInboxKinds.includes(entry.kind) ? (
                      <span className="cloud-icon-tile cloud-inbox-icon">
                        <Repeat size={14} aria-hidden="true" />
                      </span>
                    ) : entry.kind === "connected_app" ? (
                      <span className="cloud-icon-tile cloud-inbox-icon">
                        <Plug size={14} aria-hidden="true" />
                      </span>
                    ) : (
                      <PersonAvatar name={entry.actor ?? "?"} />
                    )}
                    <span className="cloud-inbox-body">
                      <span className="cloud-inbox-title">
                        {entry.issueIdentifier && (
                          <span className="cloud-issue-key">
                            {entry.issueIdentifier}
                          </span>
                        )}
                        <span>
                          {entry.issueTitle ??
                            entry.projectName ??
                            entry.runTitle ??
                            entry.actor}
                        </span>
                      </span>
                      <span className="cloud-inbox-detail">
                        {describeInboxEntry(entry)}
                      </span>
                    </span>
                    <span className="cloud-inbox-meta">
                      <RelativeTime value={entry.createdAt} compact />
                      {entry.issueState && (
                        <span
                          className="cloud-state"
                          data-state={entry.issueState}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="cloud-inbox-dismiss"
                    aria-label="Dismiss"
                    onClick={() => dismiss(entry)}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      }
    >
      {selected ? (
        <IssuePreview key={selected.id} entry={selected} />
      ) : (
        <div className="cloud-inbox-placeholder">
          <InboxIcon aria-hidden="true" />
        </div>
      )}
    </SplitView>
  );
}
