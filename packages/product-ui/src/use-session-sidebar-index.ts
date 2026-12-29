import type { ProductSession } from "@machdoch/fleet-protocol";
import type { SessionIndexQuery } from "@machdoch/fleet-protocol/session-data";
import { useEffect, useState } from "react";
import type { SessionDataSource } from "./session-data";
import type { SessionProjectFilter } from "./session-sidebar-model";
import { retainAvailableSessionProjects } from "./session-project-filter";
import {
  DEFAULT_SESSION_FILTER_PREFERENCES,
  readSessionFilterPreferences,
  writeSessionFilterPreferences,
} from "./session-filter-preferences";
import { useSessionIndex } from "./use-session-index";

const searchDebounceMs = 200;

type ConcreteStatus = SessionIndexQuery["statuses"][number];

const concreteStatuses = (
  statuses: readonly (ConcreteStatus | "any")[],
): ConcreteStatus[] =>
  statuses.filter((status): status is ConcreteStatus => status !== "any");

export function useSessionSidebarIndex(
  source: SessionDataSource | undefined,
  sessions: ProductSession[],
  filterStorageKey: string | undefined,
) {
  const [initial] = useState(() =>
    filterStorageKey
      ? readSessionFilterPreferences(filterStorageKey)
      : DEFAULT_SESSION_FILTER_PREFERENCES,
  );
  const [query, setQuery] = useState("");
  const [indexedQuery, setIndexedQuery] = useState("");
  const [scope, setScope] = useState<SessionIndexQuery["scope"]>(initial.scope);
  const [selectedStatuses, setSelectedStatuses] = useState<ConcreteStatus[]>(
    () => concreteStatuses(initial.status),
  );
  const [projectFilter, setProjectFilter] = useState<SessionProjectFilter>(
    initial.projectFilter,
  );
  const [tags, setTags] = useState<string[]>(() => [...initial.tags]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setIndexedQuery(query),
      query.trim() ? searchDebounceMs : 0,
    );
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!filterStorageKey) return;
    writeSessionFilterPreferences(filterStorageKey, {
      scope,
      status: selectedStatuses.length > 0 ? selectedStatuses : ["any"],
      projectFilter,
      tags,
    });
  }, [filterStorageKey, scope, selectedStatuses, projectFilter, tags]);

  const remote = useSessionIndex(
    source,
    {
      offset: 0,
      limit: 80,
      query: indexedQuery,
      scope,
      statuses: selectedStatuses,
      projectFilter: {
        mode: projectFilter.mode,
        projectIds: [...projectFilter.projectIds],
      },
      tags,
    },
    JSON.stringify(
      sessions.map(
        ({ id, updatedAt, messageCount, unread, archivedAt, pinnedAt }) => [
          id,
          updatedAt,
          messageCount,
          unread,
          archivedAt,
          pinnedAt,
        ],
      ),
    ),
  );

  const facets = remote.page;
  useEffect(() => {
    if (!facets) return;
    setProjectFilter((current) =>
      retainAvailableSessionProjects(
        current,
        new Set(facets.projects.map(({ id }) => id)),
      ),
    );
    const availableTags = new Set(
      facets.tags.map(({ label }) => label.toLowerCase()),
    );
    setTags((current) => {
      const retained = current.filter((tag) =>
        availableTags.has(tag.toLowerCase()),
      );
      return retained.length === current.length ? current : retained;
    });
  }, [facets]);

  return {
    query,
    setQuery,
    scope,
    setScope,
    selectedStatuses,
    setSelectedStatuses,
    projectFilter,
    setProjectFilter,
    tags,
    setTags,
    remote,
  };
}
