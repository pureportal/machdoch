"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type { CloudIssue } from "@/lib/cloud-contract";
import type { CloudIssueRelation } from "@/lib/cloud-relation-contract";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/form-dialog";
import { allPages, api, call } from "@/api/client";
import { CloudRequestError } from "./api-client";
import { IntentLink } from "./intent-link";
import { LinkIssueDialog } from "./link-issue-dialog";

export interface IssueRelationsState {
  relations: CloudIssueRelation[];
  error: string;
  refresh: () => Promise<void>;
}

export function useIssueRelations(
  issueId: string,
  initial: CloudIssueRelation[],
): IssueRelationsState {
  const [relations, setRelations] = useState(initial);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const serial = ++sequence.current;
      const result = await allPages((cursor) =>
        call(
          api.GET("/issues/{issueId}/relations", {
            params: { path: { issueId }, query: { cursor, limit: 100 } },
            signal,
          }),
        ),
      );
      if (serial === sequence.current && !signal?.aborted) {
        setRelations(result);
        setError("");
      }
    },
    [issueId],
  );
  useEffect(() => {
    const abort = new AbortController();
    async function poll() {
      try {
        await load(abort.signal);
      } catch (reason) {
        if (abort.signal.aborted) return;
        if (
          reason instanceof CloudRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          setRelations([]);
        setError((reason as Error).message);
      }
    }
    const stop = pollWhileVisible(poll, 5000);
    return () => {
      abort.abort();
      stop();
      sequence.current++;
    };
  }, [load]);
  return { relations, error, refresh: () => load() };
}

export function IssueSubIssues({
  issue,
  writable,
  state,
}: {
  issue: CloudIssue;
  writable: boolean;
  state: IssueRelationsState;
}) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const children = state.relations.filter(
    (relation) => relation.kind === "child",
  );
  const completed = children.filter((relation) =>
    ["complete", "canceled"].includes(relation.issue.state),
  ).length;
  if (!children.length && (!writable || issue.archived)) return null;
  return (
    <section className="cloud-sub-issues" aria-labelledby="sub-issues-heading">
      {children.length > 0 && (
        <header>
          <h2 id="sub-issues-heading">Sub-issues</h2>
          <span className="cloud-sub-issues-progress">
            {completed}/{children.length}
          </span>
        </header>
      )}
      {children.length > 0 && (
        <ul>
          {children.map((relation) => (
            <li key={relation.id}>
              <span
                className="cloud-state"
                data-state={relation.issue.state}
                aria-label={relation.issue.statusName}
              />
              <IntentLink href={`/cloud/issues/${relation.issue.id}`}>
                <span className="cloud-issue-key">
                  {relation.issue.identifier}
                </span>
                <span>{relation.issue.title}</span>
              </IntentLink>
            </li>
          ))}
        </ul>
      )}
      {writable &&
        !issue.archived &&
        (adding ? (
          <form
            className="cloud-sub-issue-form"
            onSubmit={(event) => {
              event.preventDefault();
              const value = title.trim();
              if (!value || pending) return;
              setPending(true);
              setError("");
              void call(
                api.POST("/issues", {
                  body: {
                    parentId: issue.id,
                    teamId: issue.teamId,
                    title: value,
                    projectId: issue.projectId,
                    cycleId: issue.cycleId,
                  },
                }),
              )
                .then(async () => {
                  setTitle("");
                  await state.refresh();
                })
                .catch((reason: Error) => setError(reason.message))
                .finally(() => setPending(false));
            }}
          >
            <input
              autoFocus
              aria-label="Sub-issue title"
              placeholder="Sub-issue title"
              value={title}
              maxLength={300}
              disabled={pending}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setAdding(false);
              }}
            />
            <Button type="submit" size="sm" disabled={pending || !title.trim()}>
              Create
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setAdding(false)}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="cloud-inline-add"
            onClick={() => setAdding(true)}
          >
            <Plus size={13} aria-hidden="true" />
            Add sub-issues
          </button>
        ))}
      {(error || state.error) && (
        <p role="alert" className="cloud-error">
          {error || state.error}
        </p>
      )}
    </section>
  );
}

const sidebarGroups = [
  ["parent", "Parent"],
  ["blocked_by", "Blocked by"],
  ["blocks", "Blocking"],
  ["related", "Related"],
  ["duplicate_of", "Duplicate of"],
  ["duplicated_by", "Duplicates"],
] as const;

export function IssueRelationSidebar({
  issue,
  writable,
  state,
}: {
  issue: CloudIssue;
  writable: boolean;
  state: IssueRelationsState;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CloudIssueRelation | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const groups = sidebarGroups
    .map(([kind, label]) => ({
      kind,
      label,
      relations: state.relations.filter((relation) => relation.kind === kind),
    }))
    .filter((group) => group.relations.length);
  return (
    <section className="cloud-aside-section" aria-label="Relations">
      <header>
        <h2 ref={heading} tabIndex={-1}>
          Relations
        </h2>
        {writable && !issue.archived && (
          <button
            type="button"
            className="cloud-aside-add"
            aria-label="Link issue"
            onClick={() => setAdding(true)}
          >
            <Plus size={13} />
          </button>
        )}
      </header>
      {groups.map((group) => (
        <div
          key={group.kind}
          className="cloud-aside-relations"
          role="group"
          aria-label={group.label}
        >
          <h3>{group.label}</h3>
          <ul>
            {group.relations.map((relation) => (
              <li key={relation.id}>
                <span
                  className="cloud-state"
                  data-state={relation.issue.state}
                  aria-label={relation.issue.statusName}
                />
                <IntentLink href={`/cloud/issues/${relation.issue.id}`}>
                  <span className="cloud-issue-key">
                    {relation.issue.identifier}
                  </span>{" "}
                  {relation.issue.title}
                </IntentLink>
                {writable && (
                  <button
                    type="button"
                    aria-label={`Remove link to ${relation.issue.identifier}`}
                    onClick={() => setRemoving(relation)}
                  >
                    <X size={12} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <LinkIssueDialog
        issue={issue}
        open={adding}
        onOpenChange={setAdding}
        onSaved={state.refresh}
      />
      <FormDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove link"
        submitLabel="Remove link"
        focusWhenOpenerRemoved={heading}
        onSubmit={async () => {
          if (!removing) return;
          await call(
            api.DELETE("/issues/{issueId}/relations/{relationId}", {
              params: { path: { issueId: issue.id, relationId: removing.id } },
            }),
          );
          await state.refresh();
        }}
      >
        <p>
          {removing?.issue.identifier} · {removing?.issue.title}
        </p>
      </FormDialog>
    </section>
  );
}
