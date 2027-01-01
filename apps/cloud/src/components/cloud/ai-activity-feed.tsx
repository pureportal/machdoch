"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BrainCircuit, X } from "lucide-react";
import {
  api,
  call,
  type AiActivityEntry,
  type AiActivityPage,
} from "@/api/client";
import {
  aiActivityFilters,
  aiActivityPageSize,
  mimoriiLogsUrl,
  type AiActivityFilter,
} from "@/lib/cloud-activity-contract";
import { Button } from "@/components/ui/button";
import { IntentLink } from "./intent-link";
import { PageHeader } from "./page-header";
import { RelativeTime } from "./relative-time";
import { ErrorToast } from "./toast";
import { ViewTabs } from "./view-tabs";

export type AiActivityScope =
  | { kind: "run"; id: string; title: string }
  | { kind: "client"; id: string; title: string };

const filterLabels: Record<AiActivityFilter, string> = {
  all: "All",
  agent: "Agent",
  tasks: "Tasks",
  model: "Model calls",
  clients: "Clients",
};
const pollMs = 10_000;
const mimoriiFailure = "Mimorii is not receiving AI activity.";
const dayFormat = new Intl.DateTimeFormat("en", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
const numberFormat = new Intl.NumberFormat("en");

function readFeed(
  filter: AiActivityFilter,
  problems: boolean,
  scope: AiActivityScope | null,
  cursor?: string,
) {
  return call(
    api.GET("/ai-activity-entries", {
      params: {
        query: {
          filter,
          problems: problems ? "true" : "false",
          limit: aiActivityPageSize,
          ...(scope?.kind === "run" ? { runId: scope.id } : {}),
          ...(scope?.kind === "client" ? { clientId: scope.id } : {}),
          ...(cursor ? { cursor } : {}),
        },
      },
    }),
  );
}

function groupByDay(entries: AiActivityEntry[]) {
  const groups: { day: string; entries: AiActivityEntry[] }[] = [];
  for (const entry of entries) {
    const day = entry.occurredAt.slice(0, 10);
    const group = groups.at(-1);
    if (group?.day === day) group.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

function usage(entry: AiActivityEntry): string[] {
  return [
    entry.client ? null : entry.actorName,
    entry.client ? entry.provider : null,
    entry.model,
    entry.tokens === null
      ? null
      : `${numberFormat.format(entry.tokens)} tokens`,
    entry.durationMs === null
      ? null
      : `${(entry.durationMs / 1000).toFixed(1)} s`,
  ].filter((value): value is string => Boolean(value));
}

function ActivityEntry({ entry }: { entry: AiActivityEntry }) {
  const meta = usage(entry);
  return (
    <li className="cloud-ai-activity-entry" data-status={entry.status}>
      <span className="cloud-ai-activity-dot" aria-hidden="true" />
      <div className="cloud-ai-activity-body">
        <p className="cloud-ai-activity-title">
          <span>{entry.title}</span>
          {entry.run && (
            <IntentLink href={`/cloud/tasks/${entry.run.id}`}>
              {entry.issue && <span>{entry.issue.identifier}</span>}
              {entry.run.title}
            </IntentLink>
          )}
          {entry.chatId && (
            <IntentLink href={`/cloud/chat/${entry.chatId}`}>
              Conversation
            </IntentLink>
          )}
          {entry.client && (
            <IntentLink
              href={`/instances/${encodeURIComponent(entry.client.id)}`}
            >
              {entry.client.name}
            </IntentLink>
          )}
        </p>
        {entry.detail && (
          <p className="cloud-ai-activity-detail">{entry.detail}</p>
        )}
        {meta.length > 0 && (
          <p className="cloud-ai-activity-meta">{meta.join(" · ")}</p>
        )}
      </div>
      <RelativeTime value={entry.occurredAt} />
    </li>
  );
}

export function AiActivityView({
  initial,
  scope,
  admin,
}: {
  initial: AiActivityPage;
  scope: AiActivityScope | null;
  admin: boolean;
}) {
  const [filter, setFilter] = useState<AiActivityFilter>("all");
  const [problems, setProblems] = useState(false);
  const [latest, setLatest] = useState(initial);
  const [older, setOlder] = useState<AiActivityEntry[]>([]);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const selection = useRef({ filter, problems });
  selection.current = { filter, problems };
  const filters = aiActivityFilters.filter(
    (entry) => entry !== "clients" || (admin && scope?.kind !== "run"),
  );

  const refresh = useCallback(
    async (nextFilter: AiActivityFilter, nextProblems: boolean) => {
      const page = await readFeed(nextFilter, nextProblems, scope);
      const current = selection.current;
      if (current.filter !== nextFilter || current.problems !== nextProblems)
        return null;
      setLatest(page);
      setError("");
      return page;
    },
    [scope],
  );

  useEffect(() => {
    const stop = pollWhileVisible(
      async () => {
        const current = selection.current;
        await refresh(current.filter, current.problems).catch((reason: Error) =>
          setError(reason.message),
        );
      },
      pollMs,
      { immediate: false },
    );
    return stop;
  }, [refresh]);

  function choose(nextFilter: AiActivityFilter, nextProblems: boolean) {
    setFilter(nextFilter);
    setProblems(nextProblems);
    selection.current = { filter: nextFilter, problems: nextProblems };
    setOlder([]);
    setLoading(true);
    void refresh(nextFilter, nextProblems)
      .then((page) => {
        if (page) setCursor(page.nextCursor);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }

  function loadMore() {
    if (!cursor) return;
    setLoading(true);
    void readFeed(filter, problems, scope, cursor)
      .then((page) => {
        setOlder((current) => [...current, ...page.items]);
        setCursor(page.nextCursor);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }

  const shown = new Set(latest.items.map((entry) => entry.id));
  const entries = [
    ...latest.items,
    ...older.filter((entry) => !shown.has(entry.id)),
  ];
  const mimorii = latest.mimorii;
  const failing = Boolean(mimorii?.enabled && mimorii.failing);
  const initiallyFailing = Boolean(
    initial.mimorii?.enabled && initial.mimorii.failing,
  );
  return (
    <>
      <PageHeader title="AI activity">
        {mimorii?.enabled && (
          <Button variant="outline" asChild>
            <a
              href={mimoriiLogsUrl(mimorii.url)}
              target="_blank"
              rel="noreferrer"
            >
              Open in Mimorii
              <ArrowUpRight />
            </a>
          </Button>
        )}
        {admin && !mimorii && (
          <Button variant="outline" asChild>
            <IntentLink href="/cloud/settings/mimorii">
              Connect Mimorii
            </IntentLink>
          </Button>
        )}
      </PageHeader>
      <ErrorToast message={error} />
      <ErrorToast
        message={failing && !initiallyFailing ? mimoriiFailure : null}
      />
      {initiallyFailing && (
        <p role="alert" className="cloud-error">
          {mimoriiFailure}
          {admin && (
            <>
              {" "}
              <IntentLink href="/cloud/settings/mimorii">
                Review the connection
              </IntentLink>
            </>
          )}
        </p>
      )}
      <div className="cloud-toolbar">
        <ViewTabs
          label="Activity types"
          current={filter}
          tabs={filters.map((entry) => ({
            id: entry,
            label: filterLabels[entry],
          }))}
          onSelect={(id) => choose(id, problems)}
        />
        <div className="cloud-toolbar-end">
          {scope && (
            <IntentLink
              className="cloud-ai-activity-scope"
              href="/cloud/activity"
            >
              {scope.title}
              <X size={13} aria-label="Show all activity" />
            </IntentLink>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={problems}
            onClick={() => choose(filter, !problems)}
          >
            Problems only
          </Button>
        </div>
      </div>
      {!entries.length ? (
        <div className="cloud-empty">
          <BrainCircuit aria-hidden="true" />
          <p>
            {filter === "all" && !problems && !scope
              ? "No AI activity yet."
              : "No matching activity."}
          </p>
        </div>
      ) : (
        <div className="cloud-ai-activity" aria-busy={loading || undefined}>
          {groupByDay(entries).map((group) => (
            <section key={group.day} aria-label={group.day}>
              <h2>{dayFormat.format(new Date(`${group.day}T12:00:00Z`))}</h2>
              <ol>
                {group.entries.map((entry) => (
                  <ActivityEntry key={entry.id} entry={entry} />
                ))}
              </ol>
            </section>
          ))}
          {cursor && (
            <Button variant="outline" disabled={loading} onClick={loadMore}>
              Load older activity
            </Button>
          )}
        </div>
      )}
    </>
  );
}
