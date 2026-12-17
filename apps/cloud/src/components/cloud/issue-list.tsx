"use client";

import { holderCan } from "@/lib/cloud-permissions";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, CircleDot, Search } from "lucide-react";
import type { CloudIssueSummary, CloudWorkspace } from "@/lib/cloud-contract";
import type { CloudLabel } from "@/api/client";
import {
  issueScopes,
  parseIssueScope,
  parseIssueSort,
  type IssueScope,
} from "@/lib/issue-scopes";
import {
  encodeIssueFilter,
  issueFilterKeys,
  meFilterValue,
  noneFilterValue,
  parseIssueFilterTree,
} from "@/lib/issue-filter-model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, call } from "@/api/client";
import { IssueBoard } from "./issue-board";
import { IssueBulkBar } from "./issue-bulk-bar";
import {
  hasIssueFilters,
  IssueFilterButton,
  IssueFilterChips,
  useIssueFilterState,
} from "./issue-filters";
import { IssueDisplayMenu } from "./issue-display-menu";
import {
  filterFieldDefinitions,
  type FilterReferences,
} from "./issue-filter-fields";
import { CreateIssue } from "./issue-form";
import { IssueRows } from "./issue-rows";
import { issueNavigationKey } from "./issue-header";
import { useAgentPageEntity } from "./agent/agent-shell";
import { SaveViewDialog } from "./save-view-dialog";
import { useToast } from "./toast";
import { useIssueList } from "./use-issue-list";
import { useIssueSelection } from "./use-issue-selection";
import { useIssueGroups } from "./use-issue-groups";
import { useIssueDisplay } from "./use-issue-display";
import { IssueViewBar } from "./issue-view-bar";
import { hiddenPropertyList } from "@/lib/issue-display";
import {
  pinnedViewHref,
  savedViewHref,
  savedViewParameter,
  viewFilters,
  type SavedView,
} from "@/lib/cloud-view-contract";

const filterParameters = [...issueFilterKeys, "teamId", "query", "archived"];

export function IssueList({
  workspace,
  issues: initial,
  nextCursor,
  labels,
  views,
  pinned,
  references,
}: {
  workspace: CloudWorkspace;
  issues: CloudIssueSummary[];
  nextCursor: string | null;
  labels: CloudLabel[];
  views: SavedView[];
  pinned: SavedView[] | null;
  references: FilterReferences;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const listKey = search.toString();
  const toast = useToast();
  const { issues, apply, append } = useIssueList(initial, workspace, listKey);
  const writable = holderCan(workspace.actor, "issues.edit");
  const query = search.get("query") ?? "";
  const scope = parseIssueScope(search.get("scope"));
  const teamId = search.get("teamId");
  const team = workspace.teams.find((entry) => entry.id === teamId);
  const activeView = views.find(
    (view) => view.id === search.get(savedViewParameter),
  );
  useAgentPageEntity(
    activeView
      ? { kind: "view", id: activeView.id, label: activeView.name, title: null }
      : team
        ? { kind: "team", id: team.id, label: team.name, title: null }
        : null,
  );
  const definitions = useMemo(
    () => filterFieldDefinitions(workspace, labels, teamId, references),
    [workspace, labels, teamId, references],
  );
  const filters = useIssueFilterState(
    new URLSearchParams(search),
    definitions,
    workspace.teams,
    navigate,
  );
  const singleValue = (field: "project" | "cycle") => {
    const condition = filters.tree.conditions.find(
      (entry) => entry.field === field && !entry.negated,
    );
    const value = condition?.values.length === 1 ? condition.values[0] : null;
    return value && value !== noneFilterValue && value !== meFilterValue
      ? value
      : undefined;
  };
  const { options, groups } = useIssueGroups(issues, workspace, teamId, search);
  const display = useIssueDisplay();
  const currentViewFilters = {
    ...viewFilters(search),
    hide: hiddenPropertyList(display.hidden),
  };
  const [searchText, setSearchText] = useState(query);
  const { selected, selectedIssues, toggle, clear } = useIssueSelection(
    issues,
    groups,
  );
  const [savingView, setSavingView] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loaded, setLoaded] = useState<{
    listKey: string;
    cursor: string | null;
  } | null>(null);
  const cursor = loaded?.listKey === listKey ? loaded.cursor : nextCursor;
  useEffect(() => setSearchText(query), [query]);
  useEffect(() => {
    sessionStorage.setItem(
      issueNavigationKey,
      JSON.stringify({
        ids: groups.flatMap((group) => group.issues.map((issue) => issue.id)),
        href: `${location.pathname}${location.search}`,
      }),
    );
  }, [groups]);
  function navigate(next: URLSearchParams) {
    const encoded = next.toString();
    router.push(`/cloud/issues${encoded ? `?${encoded}` : ""}`);
  }
  function setFilter(name: string, value: string) {
    const next = new URLSearchParams(search);
    if (value) next.set(name, value);
    else next.delete(name);
    navigate(next);
  }
  function scopeHref(entry: IssueScope) {
    const parameters = new URLSearchParams(search);
    if (entry === "all") parameters.delete("scope");
    else parameters.set("scope", entry);
    const encoded = parameters.toString();
    return `/cloud/issues${encoded ? `?${encoded}` : ""}`;
  }
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilter("query", searchText.trim());
  }
  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    const parameters = Object.fromEntries(search);
    const filter = encodeIssueFilter(parseIssueFilterTree(parameters));
    try {
      const page = await call(
        api.GET("/issues", {
          params: {
            query: {
              teamId: team?.id,
              scope,
              filter: filter || undefined,
              query: query || undefined,
              archived: parameters.archived === "true" ? "true" : undefined,
              sort: `${parameters.order === "reverse" ? "-" : ""}${parseIssueSort(parameters.sort)}`,
              cursor,
              limit: 100,
            },
          },
        }),
      );
      append(page.items);
      setLoaded({ listKey, cursor: page.nextCursor });
    } catch (reason) {
      toast((reason as Error).message, "error");
    } finally {
      setLoadingMore(false);
    }
  }
  const clearable = filterParameters.some((name) => search.has(name));
  return (
    <>
      {activeView && (
        <IssueViewBar
          view={activeView}
          filters={currentViewFilters}
          writable={writable}
          teams={workspace.teams}
          teamId={teamId}
          pinnedIds={pinned?.map((view) => view.id) ?? null}
        />
      )}
      <div className="cloud-issue-toolbar">
        <nav className="cloud-scope-tabs" aria-label="Issue views">
          {(Object.keys(issueScopes) as IssueScope[]).map((entry) => (
            <Link
              key={entry}
              href={scopeHref(entry)}
              aria-current={entry === scope && !activeView ? "page" : undefined}
            >
              {issueScopes[entry].label}
            </Link>
          ))}
          {teamId &&
            pinned?.map((view) => (
              <Link
                key={view.id}
                href={pinnedViewHref(view, teamId)}
                aria-current={view.id === activeView?.id ? "page" : undefined}
              >
                {view.name}
              </Link>
            ))}
        </nav>
        <form
          className="cloud-issue-search"
          role="search"
          onSubmit={submitSearch}
        >
          <Search size={14} aria-hidden="true" />
          <Input
            name="query"
            aria-label="Search issues"
            placeholder="Search…"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            maxLength={200}
          />
        </form>
        <div className="cloud-issue-toolbar-actions">
          <IssueFilterButton
            fields={filters.fields}
            selected={filters.selected}
            onToggle={filters.toggle}
          />
          <IssueDisplayMenu
            search={new URLSearchParams(search)}
            setFilter={setFilter}
            layout
            archived
          />
          {!activeView && (
            <Button
              variant="ghost"
              size="sm"
              className="cloud-filter-button"
              aria-label="Save view"
              title="Save view"
              onClick={() => setSavingView(true)}
            >
              <Bookmark />
            </Button>
          )}
          <CreateIssue
            workspace={workspace}
            teamId={teamId ?? undefined}
            projectId={singleValue("project")}
            cycleId={singleValue("cycle")}
            compactLabel="New issue"
            shortcut
            key={search.has("new") ? "new" : "default"}
            autoOpen={search.has("new")}
          />
        </div>
      </div>
      {(hasIssueFilters(filters) || (!!team && workspace.teams.length > 1)) && (
        <IssueFilterChips
          state={filters}
          definitions={definitions}
          workspace={workspace}
          onClear={() => {
            const kept = new URLSearchParams(search);
            for (const name of filterParameters) kept.delete(name);
            navigate(kept);
          }}
        />
      )}
      {!issues.length ? (
        <div className="cloud-empty">
          <CircleDot aria-hidden="true" />
          <p>
            {clearable
              ? "No matching issues."
              : scope === "all"
                ? "No issues yet."
                : `No issues in ${issueScopes[scope].label.toLowerCase()}.`}
          </p>
          {!workspace.teams.length && writable && (
            <Link className="underline" href="/cloud/teams">
              Create a team
            </Link>
          )}
        </div>
      ) : options.board ? (
        <IssueBoard
          groups={groups}
          issues={issues}
          workspace={workspace}
          writable={writable}
          apply={apply}
          density={options.density}
        />
      ) : (
        <IssueRows
          groups={groups}
          workspace={workspace}
          writable={writable}
          apply={apply}
          selected={selected}
          onToggle={toggle}
          density={options.density}
          showEmpty={options.emptyGroups}
        />
      )}
      {cursor && (
        <div className="cloud-load-more">
          <Button
            variant="ghost"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
      {selectedIssues.length > 0 && (
        <IssueBulkBar
          issues={selectedIssues}
          workspace={workspace}
          apply={apply}
          onClear={clear}
        />
      )}
      <SaveViewDialog
        open={savingView}
        onOpenChange={setSavingView}
        filters={currentViewFilters}
        writable={writable}
        teams={workspace.teams}
        defaultTeamId={teamId}
        onSaved={(id) =>
          router.push(savedViewHref({ id, filters: currentViewFilters }))
        }
      />
    </>
  );
}
