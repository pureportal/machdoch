import { CopyContextMenu } from "@machdoch/media-studio/tauri/ui/components/ui/copy-context-menu.js";
import { Check, ExternalLink, Minus, Plus, Undo2 } from "lucide-react";
import { useEffect, useState, type JSX, type KeyboardEvent } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { EmptyState } from "@machdoch/media-studio/tauri/ui/components/ui/empty-state.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type { WorkspaceGitChange, WorkspaceGitOverview } from "../runtime";
import type { WorkspaceGitControls } from "./use-workspace-git";
import {
  askWorkspaceAgent,
  diffReviewPrompt,
} from "./workspace-agent-requests";
import { WorkspaceGitCommitBox } from "./workspace-git-commit-box";
import { WorkspaceGitConflictEditor } from "./workspace-git-conflict-editor";
import { WorkspaceGitDiffView } from "./workspace-git-diff";
import { prefetchWorkspaceGitDiff } from "./workspace-git-diff-cache";
import { WorkspaceGitLineStats } from "./workspace-git-line-stats";
import {
  groupWorkspaceGitChanges,
  workspaceGitChangeLabel,
} from "./workspace-git-model";

export type WorkspaceGitPathAction = "open" | "reveal";

const ROW_SELECTOR = "[data-git-change-row]";

const statusTone = (change: WorkspaceGitChange): string => {
  if (change.conflicted) return "text-rose-400";
  if (change.untracked) return "text-emerald-300";
  if (change.status.includes("D")) return "text-rose-300";
  if (change.status.includes("R")) return "text-violet-300";
  return "text-amber-300";
};

const statusLetter = (change: WorkspaceGitChange, staged: boolean): string => {
  if (change.conflicted) return "!";
  if (change.untracked) return "U";
  const code = staged ? change.status[0] : change.status[1];
  return code && code !== " " ? code : (change.status.trim()[0] ?? "M");
};

const splitPath = (path: string): [string, string] => {
  const separator = path.lastIndexOf("/");
  return separator < 0
    ? [path, ""]
    : [path.slice(separator + 1), path.slice(0, separator)];
};

const lineTotals = (
  changes: readonly WorkspaceGitChange[],
): { additions: number; deletions: number } =>
  changes.reduce(
    (totals, change) => ({
      additions: totals.additions + (change.additions ?? 0),
      deletions: totals.deletions + (change.deletions ?? 0),
    }),
    { additions: 0, deletions: 0 },
  );

const ChangeRow = ({
  change,
  staged,
  selected,
  busy,
  onSelect,
  onPrefetch,
  onToggleStage,
  onOpen,
}: {
  change: WorkspaceGitChange;
  staged: boolean;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onPrefetch: () => void;
  onToggleStage: () => void;
  onOpen: () => void;
}): JSX.Element => {
  const [name, directory] = splitPath(change.path);
  return (
    <li
      onPointerEnter={onPrefetch}
      className={cn(
        "group relative flex min-w-0 items-center rounded-md hover:bg-(--app-hover)",
        selected && "bg-sky-500/15 hover:bg-sky-500/20",
      )}
    >
      <CopyContextMenu
        selectable={false}
        values={[
          { label: "Copy relative path", value: change.path },
          ...(change.originalPath
            ? [{ label: "Copy original path", value: change.originalPath }]
            : []),
        ]}
      >
        <button
          type="button"
          data-git-change-row=""
          aria-pressed={selected}
          aria-label={`${change.path}, ${workspaceGitChangeLabel(change)}`}
          onClick={onSelect}
          onFocus={onPrefetch}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-sky-500/70"
        >
          <code
            aria-hidden="true"
            className={cn(
              "w-3 shrink-0 text-center text-xs font-semibold",
              statusTone(change),
            )}
          >
            {statusLetter(change, staged)}
          </code>
          <span className="min-w-0 truncate text-xs text-slate-200">
            {name}
          </span>
          {directory ? (
            <span className="min-w-0 flex-1 truncate text-[11px] text-slate-600">
              {directory}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          <span className="flex min-w-12 shrink-0 justify-end group-focus-within:invisible group-hover:invisible">
            <WorkspaceGitLineStats
              additions={change.additions}
              deletions={change.deletions}
            />
          </span>
        </button>
      </CopyContextMenu>
      <div className="invisible absolute inset-y-0 right-1 flex items-center group-focus-within:visible group-hover:visible">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Open ${change.path}`}
          disabled={change.status.includes("D")}
          onClick={onOpen}
        >
          <ExternalLink />
        </Button>
        {change.conflicted ? null : (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`${staged ? "Unstage" : "Stage"} ${change.path}`}
            disabled={busy}
            onClick={onToggleStage}
          >
            {staged ? <Minus /> : <Plus />}
          </Button>
        )}
      </div>
    </li>
  );
};

const ChangeGroup = ({
  title,
  changes,
  staged,
  selectedPath,
  busy,
  actionLabel,
  onAction,
  onSelect,
  onPrefetch,
  onToggleStage,
  onOpen,
}: {
  title: string;
  changes: readonly WorkspaceGitChange[];
  staged: boolean;
  selectedPath: string | null;
  busy: boolean;
  actionLabel: string;
  onAction: () => void;
  onSelect: (path: string) => void;
  onPrefetch: (path: string) => void;
  onToggleStage: (change: WorkspaceGitChange) => void;
  onOpen: (path: string) => void;
}): JSX.Element => {
  const totals = lineTotals(changes);
  return (
    <section aria-label={title} className="min-w-0">
      <header className="flex h-7 items-center gap-2 px-2">
        <h4 className="text-[11px] font-medium text-slate-500">{title}</h4>
        <span
          className={cn(
            "min-w-6 rounded-full bg-slate-800 px-1.5 text-center text-[10px] text-slate-400 tabular-nums",
            changes.length === 0 && "invisible",
          )}
        >
          {changes.length}
        </span>
        <WorkspaceGitLineStats
          additions={totals.additions}
          deletions={totals.deletions}
          blocks
        />
        <span className="flex-1" />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={onAction}
          className={cn("text-slate-400", changes.length === 0 && "invisible")}
        >
          {staged ? <Minus /> : <Plus />}
          {actionLabel}
        </Button>
      </header>
      <ul className="space-y-px">
        {changes.map((change) => (
          <ChangeRow
            key={`${staged ? "staged" : "worktree"}:${change.path}`}
            change={change}
            staged={staged}
            selected={selectedPath === change.path}
            busy={busy}
            onSelect={() => onSelect(change.path)}
            onPrefetch={() => onPrefetch(change.path)}
            onToggleStage={() => onToggleStage(change)}
            onOpen={() => onOpen(change.path)}
          />
        ))}
      </ul>
    </section>
  );
};

const moveRowFocus = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(ROW_SELECTOR),
  );
  const index = rows.findIndex((row) => row === document.activeElement);
  if (index === -1) return;
  const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
};

export const WorkspaceGitChanges = ({
  controls,
  overview,
  onOpenPath,
}: {
  controls: WorkspaceGitControls;
  overview: WorkspaceGitOverview;
  onOpenPath: (path: string, action: WorkspaceGitPathAction) => void;
}): JSX.Element => {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const groups = groupWorkspaceGitChanges(overview.changes);
  const ordered = [...groups.conflicts, ...groups.staged, ...groups.unstaged];
  const selectedChange =
    overview.changes.find((change) => change.path === selectedPath) ??
    ordered[0] ??
    null;
  const prefetch = (path: string): void =>
    prefetchWorkspaceGitDiff(
      overview.workspaceRoot,
      overview.repositoryRoot,
      path,
      overview,
    );

  useEffect(() => {
    setSelectedPath(null);
  }, [overview.repositoryRoot]);

  const selectedIndex = selectedChange
    ? ordered.findIndex((change) => change.path === selectedChange.path)
    : -1;
  const neighbors = [ordered[selectedIndex - 1], ordered[selectedIndex + 1]]
    .flatMap((change) => (change ? [change.path] : []))
    .join("\n");
  useEffect(() => {
    for (const path of neighbors.split("\n").filter(Boolean)) {
      prefetchWorkspaceGitDiff(
        overview.workspaceRoot,
        overview.repositoryRoot,
        path,
        overview,
      );
    }
  }, [neighbors, overview]);

  const toggleStage = (change: WorkspaceGitChange, staged: boolean): void => {
    void controls.runAction(staged ? "unstage" : "stage", {
      paths: [change.path],
    });
  };

  const discard = (change: WorkspaceGitChange): void => {
    if (
      !window.confirm(
        `Discard all changes in ${change.path}? They are kept as a stash.`,
      )
    )
      return;
    void controls.runAction("discard", { paths: [change.path] });
  };

  const groupProps = {
    selectedPath: selectedChange?.path ?? null,
    busy: controls.busy,
    onSelect: setSelectedPath,
    onPrefetch: prefetch,
    onOpen: (path: string) => onOpenPath(path, "open"),
  };

  return (
    <div
      className={cn(
        "grid min-w-0 gap-4",
        selectedChange && "lg:grid-cols-[minmax(16rem,24rem)_minmax(0,1fr)]",
      )}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {overview.clean ? (
          <EmptyState icon={Check} title="Working tree clean" size="compact" />
        ) : (
          <div className="space-y-3" onKeyDown={moveRowFocus}>
            <WorkspaceGitCommitBox
              key={overview.repositoryRoot}
              overview={overview}
              controls={controls}
            />
            {groups.conflicts.length > 0 ? (
              <ChangeGroup
                {...groupProps}
                title="Conflicts"
                changes={groups.conflicts}
                staged={false}
                actionLabel="Mark resolved"
                onAction={() =>
                  void controls.runAction("stage", {
                    paths: groups.conflicts.map((change) => change.path),
                  })
                }
                onToggleStage={(change) => toggleStage(change, false)}
              />
            ) : null}
            <ChangeGroup
              {...groupProps}
              title="Staged"
              changes={groups.staged}
              staged
              actionLabel="Unstage all"
              onAction={() => void controls.runAction("unstage-all")}
              onToggleStage={(change) => toggleStage(change, true)}
            />
            {groups.unstaged.length > 0 ? (
              <ChangeGroup
                {...groupProps}
                title="Changes"
                changes={groups.unstaged}
                staged={false}
                actionLabel="Stage all"
                onAction={() => void controls.runAction("stage-all")}
                onToggleStage={(change) => toggleStage(change, false)}
              />
            ) : null}
            {overview.changesTruncated ? (
              <p className="px-2 text-xs text-slate-500">
                Showing {overview.changes.length} of {overview.totalChanges}
              </p>
            ) : null}
          </div>
        )}
      </div>
      {selectedChange?.conflicted ? (
        <WorkspaceGitConflictEditor
          key={`${overview.repositoryRoot}
${selectedChange.path}`}
          controls={controls}
          overview={overview}
          change={selectedChange}
        />
      ) : selectedChange ? (
        <WorkspaceGitDiffView
          workspaceRoot={overview.workspaceRoot}
          repositoryRoot={overview.repositoryRoot}
          change={selectedChange}
          revision={overview}
          lineActions={{
            busy: controls.busy,
            apply: (options) => controls.runAction("apply-patch", options),
          }}
          headerActions={
            selectedChange.staged ||
            selectedChange.unstaged ||
            selectedChange.untracked ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Discard changes"
                disabled={controls.busy}
                onClick={() => discard(selectedChange)}
              >
                <Undo2 className="size-3.5" />
              </Button>
            ) : undefined
          }
          onAskAgent={(patch) =>
            askWorkspaceAgent({
              workspaceRoot: overview.workspaceRoot,
              prompt: diffReviewPrompt(
                overview.repositoryRoot,
                selectedChange.path,
                patch,
              ),
            })
          }
          onOpenFile={() => onOpenPath(selectedChange.path, "open")}
          onRevealFile={() => onOpenPath(selectedChange.path, "reveal")}
        />
      ) : null}
    </div>
  );
};
