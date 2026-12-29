import { Check, ChevronDown, RotateCcw, Search, X } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Popover } from "radix-ui";
import { WorkspaceIcon } from "./composer-icons";
import {
  ALL_SESSION_PROJECTS_FILTER,
  SESSION_PROJECT_FILTER_MODES,
  type SessionProjectFilter,
} from "./session-sidebar-model";
import {
  DEFAULT_SESSION_PROJECT_FILTER,
  toggleSessionProjectFilterProject,
} from "./session-project-filter";
import { rankWorkspaceOptions } from "./workspace-option-search";

export interface SessionProjectFacet {
  id: string;
  label: string;
  path: string | null;
  count?: number | undefined;
}

const optionSelector = "[data-project-filter-option]";

const parentPath = (path: string): string | null => {
  const trimmed = path.replace(/[\\/]+$/u, "");
  const separator = Math.max(
    trimmed.lastIndexOf("\\"),
    trimmed.lastIndexOf("/"),
  );
  return separator > 0 ? trimmed.slice(0, separator) : null;
};

const filterLabel = (
  filter: SessionProjectFilter,
  selected: readonly SessionProjectFacet[],
): string => {
  const [first] = selected;
  if (!first) return "All workspaces";
  const selection =
    selected.length === 1 ? first.label : `${selected.length} workspaces`;
  return filter.mode === "exclude" ? `All except ${selection}` : selection;
};

function ProjectOption({
  label,
  checked,
  excluded,
  detail,
  count,
  title,
  onToggle,
}: {
  label: string;
  checked: boolean;
  excluded: boolean;
  detail?: string | null;
  count?: number | undefined;
  title?: string | null;
  onToggle: () => void;
}): React.ReactElement {
  const Indicator = excluded ? X : Check;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      data-project-filter-option=""
      data-excluded={(checked && excluded) || undefined}
      className="m-product-project-option"
      title={title ?? undefined}
      onClick={onToggle}
    >
      <span className="m-product-project-check" aria-hidden="true">
        {checked ? <Indicator /> : null}
      </span>
      <span className="m-product-project-label">
        <span>{label}</span>
        {detail ? <small>{detail}</small> : null}
      </span>
      {count === undefined ? null : (
        <span className="m-product-project-count">{count}</span>
      )}
    </button>
  );
}

export function SessionProjectFilterMenu({
  filter,
  projects,
  onFilterChange,
}: {
  filter: SessionProjectFilter;
  projects: readonly SessionProjectFacet[];
  onFilterChange: (filter: SessionProjectFilter) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const ranked = useMemo(
    () => rankWorkspaceOptions(projects, searchText),
    [projects, searchText],
  );
  const duplicateLabels = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { label } of projects)
      (seen.has(label) ? duplicates : seen).add(label);
    return duplicates;
  }, [projects]);
  const selected = projects.filter((project) =>
    filter.projectIds.includes(project.id),
  );
  const active = selected.length > 0;
  const resettable =
    filter.projectIds.length > 0 ||
    filter.mode !== DEFAULT_SESSION_PROJECT_FILTER.mode;
  const searching = searchText.trim().length > 0;
  const label = filterLabel(filter, selected);
  const toggle = (projectId: string): void =>
    onFilterChange(toggleSessionProjectFilterProject(filter, projectId));
  const reset = (): void => onFilterChange(DEFAULT_SESSION_PROJECT_FILTER);
  const options = (): HTMLElement[] => [
    ...(list.current?.querySelectorAll<HTMLElement>(optionSelector) ?? []),
  ];
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      options()[0]?.focus();
      return;
    }
    const best = ranked[0];
    if (event.key === "Enter" && searching && best) {
      event.preventDefault();
      toggle(best.id);
    }
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const offset =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (offset === 0) return;
    event.preventDefault();
    const elements = options();
    const next = elements.indexOf(event.target as HTMLElement) + offset;
    if (next < 0) searchInput.current?.focus();
    else elements[Math.min(next, elements.length - 1)]?.focus();
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearchText("");
      }}
    >
      <div className="m-product-project-filter">
        <Popover.Trigger asChild>
          <button
            ref={trigger}
            type="button"
            className="m-product-session-filter-select"
            data-active={active}
            aria-label={`Workspace filter: ${label}`}
          >
            <WorkspaceIcon aria-hidden="true" />
            <span>{label}</span>
            {active ? null : <ChevronDown aria-hidden="true" />}
          </button>
        </Popover.Trigger>
        {active ? (
          <button
            type="button"
            className="m-product-project-clear"
            aria-label="Reset workspace filter"
            onClick={reset}
          >
            <X aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <Popover.Portal
        container={trigger.current?.closest<HTMLElement>(".machdoch-product")}
      >
        <Popover.Content
          className="m-product-project-menu"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchInput.current?.focus();
          }}
        >
          <div className="m-product-project-menu-toolbar">
            <div role="group" aria-label="Workspace match">
              {SESSION_PROJECT_FILTER_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={filter.mode === mode.id}
                  data-mode={mode.id}
                  onClick={() => onFilterChange({ ...filter, mode: mode.id })}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Reset workspace filter"
              disabled={!resettable}
              onClick={reset}
            >
              <RotateCcw aria-hidden="true" />
            </button>
          </div>
          <label className="m-product-search m-product-project-search">
            <Search aria-hidden="true" />
            <span className="m-product-visually-hidden">Search workspaces</span>
            <input
              ref={searchInput}
              value={searchText}
              placeholder="Search workspaces"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setSearchText(event.target.value)}
              onKeyDown={onSearchKeyDown}
            />
          </label>
          <div
            ref={list}
            role="group"
            aria-label="Workspaces"
            className="m-product-project-list"
            onKeyDown={onListKeyDown}
          >
            {searching ? null : (
              <>
                <ProjectOption
                  label="All workspaces"
                  checked={!active}
                  excluded={false}
                  onToggle={() => toggle(ALL_SESSION_PROJECTS_FILTER)}
                />
                <div
                  className="m-product-project-separator"
                  aria-hidden="true"
                />
              </>
            )}
            {ranked.map((project) => (
              <ProjectOption
                key={project.id}
                label={project.label}
                checked={filter.projectIds.includes(project.id)}
                excluded={filter.mode === "exclude"}
                detail={
                  project.path && duplicateLabels.has(project.label)
                    ? parentPath(project.path)
                    : null
                }
                count={project.count}
                title={project.path}
                onToggle={() => toggle(project.id)}
              />
            ))}
            {ranked.length === 0 ? (
              <p className="m-product-empty-small" role="status">
                No matching workspaces
              </p>
            ) : null}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
