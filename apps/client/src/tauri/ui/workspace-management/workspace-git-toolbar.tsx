import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CloudDownload,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { SearchableSelect } from "@machdoch/media-studio/tauri/ui/components/ui/searchable-select.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { StableLabel } from "@machdoch/product-ui/stable-label";
import type { WorkspaceGitAction, WorkspaceGitOverview } from "../runtime";
import { WorkspaceGitUndoButton } from "./workspace-git-undo";
import type { WorkspaceGitControls } from "./use-workspace-git";
import { WorkspaceGitBranchPicker } from "./workspace-git-branch-picker";
import { WorkspaceGitBranchTarget } from "./workspace-git-branch-target";
import {
  workspaceGitActionProgressLabel,
  workspaceGitRepositoryLabel,
} from "./workspace-git-model";

const ALL_REPOSITORIES = "";

const SUCCESS_VISIBLE_MS = 2_500;

const SyncButton = ({
  controls,
  action,
  label,
  labels = [label],
  icon: Icon,
  disabled,
  tooltip,
}: {
  controls: WorkspaceGitControls;
  action: WorkspaceGitAction;
  label: string;
  labels?: readonly string[];
  icon: typeof CloudDownload;
  disabled?: boolean;
  tooltip?: string;
}): JSX.Element => {
  const running =
    action === "fetch" ? controls.fetching : controls.pendingAction === action;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={controls.isActionBlocked(action) || disabled}
      tooltip={tooltip}
      onClick={() => void controls.runAction(action)}
      className="text-slate-300"
    >
      {running ? (
        <LoaderCircle className="size-3.5 animate-spin" />
      ) : (
        <Icon className="size-3.5" />
      )}
      <StableLabel options={labels}>{label}</StableLabel>
    </Button>
  );
};

const ActionStatus = ({
  controls,
  error,
}: {
  controls: WorkspaceGitControls;
  error: string | null;
}): JSX.Element | null => {
  const { feedback, pendingAction, fetching, fetchAllProgress } = controls;
  const [visibleSuccessId, setVisibleSuccessId] = useState<number | null>(null);
  useEffect(() => {
    if (feedback?.tone !== "success") return;
    setVisibleSuccessId(feedback.id);
    const timeout = window.setTimeout(
      () => setVisibleSuccessId(null),
      SUCCESS_VISIBLE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  if (fetchAllProgress) {
    return (
      <span
        role="status"
        className="flex min-w-0 items-center gap-1.5 text-xs text-sky-200 tabular-nums"
      >
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin"
        />
        <span className="truncate">
          Fetching {fetchAllProgress.completed} of {fetchAllProgress.total}
        </span>
      </span>
    );
  }
  const progressAction = pendingAction ?? (fetching ? "fetch" : null);
  if (progressAction) {
    return (
      <span
        role="status"
        className="flex min-w-0 items-center gap-1.5 text-xs text-sky-200"
      >
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin"
        />
        <span className="truncate">
          {workspaceGitActionProgressLabel(progressAction)}
        </span>
      </span>
    );
  }
  if (feedback?.tone === "success" && visibleSuccessId === feedback.id) {
    return (
      <span
        role="status"
        className="flex min-w-0 items-center gap-1.5 text-xs text-emerald-300"
      >
        <Check aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate" title={feedback.text}>
          {feedback.text}
        </span>
      </span>
    );
  }
  if (error) {
    return (
      <span
        role="alert"
        title={error}
        className="line-clamp-2 text-right text-xs break-words text-red-300"
      >
        {error}
      </span>
    );
  }
  return null;
};

export const WorkspaceGitToolbar = ({
  controls,
  overview,
}: {
  controls: WorkspaceGitControls;
  overview: WorkspaceGitOverview | null;
}): JSX.Element => {
  const repositories = controls.repositories?.repositories ?? [];
  const all = controls.scope === "all";
  const repositoryExpected =
    controls.repositories === null || repositories.length > 0;
  const publish = overview && !overview.upstream && !overview.detached;
  const currentBranch = overview?.localBranches.find(
    (branch) => branch.current,
  );
  return (
    <div className="@container shrink-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
        <div
          className={cn(
            "flex min-w-0 flex-[1_1_100%] items-center gap-2 @2xl:flex-[1_1_0%] @2xl:flex-nowrap",
            !all && "flex-wrap",
          )}
        >
          <div
            className={cn(
              "flex h-8 min-w-0 items-center gap-2 @2xl:flex-initial",
              !all && "flex-[1_1_100%]",
            )}
          >
            {repositories.length > 1 ? (
              <SearchableSelect
                label="Git repository"
                value={all ? ALL_REPOSITORIES : (controls.repositoryRoot ?? "")}
                options={[
                  { value: ALL_REPOSITORIES, label: "All repositories" },
                  ...repositories.map((repository) => ({
                    value: repository.repositoryRoot,
                    label: workspaceGitRepositoryLabel(repository),
                  })),
                ]}
                disabled={controls.busy}
                onChange={(value) =>
                  value === ALL_REPOSITORIES
                    ? controls.showAllRepositories()
                    : controls.selectRepository(value)
                }
                className="h-8 max-w-56 min-w-0 rounded-md border-slate-700 bg-slate-950 font-mono text-xs"
              />
            ) : null}
            {!all && overview ? (
              <WorkspaceGitBranchPicker
                controls={controls}
                overview={overview}
              />
            ) : null}
            {!all && overview && !overview.detached ? (
              <WorkspaceGitBranchTarget
                branchName={overview.branch}
                parent={currentBranch?.parent}
                trunk={overview.defaultBranch}
              />
            ) : null}
          </div>
          <div
            className={cn(
              "flex h-8 min-w-0 items-center gap-2 @2xl:min-w-36 @2xl:flex-[1_1_0%]",
              all ? "flex-1" : "flex-[1_1_100%]",
            )}
          >
            {!all && overview?.upstream ? (
              <>
                <span className="min-w-0 truncate text-[11px] text-slate-500">
                  {overview.upstream}
                </span>
                <span className="flex min-w-12 shrink-0 gap-1.5 text-xs tabular-nums">
                  {overview.ahead ? (
                    <span
                      aria-label={`${overview.ahead} ahead`}
                      className="text-emerald-300"
                    >
                      ↑{overview.ahead}
                    </span>
                  ) : null}
                  {overview.behind ? (
                    <span
                      aria-label={`${overview.behind} behind`}
                      className="text-amber-300"
                    >
                      ↓{overview.behind}
                    </span>
                  ) : null}
                </span>
              </>
            ) : null}
            <div className="flex h-8 min-w-24 flex-1 items-center justify-end">
              <ActionStatus
                controls={controls}
                error={!all && overview ? controls.error : null}
              />
            </div>
          </div>
        </div>
        {all ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={controls.busy || repositories.length === 0}
            onClick={() => void controls.fetchAllRepositories()}
            className="text-slate-300"
          >
            {controls.fetchAllProgress ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <CloudDownload className="size-3.5" />
            )}
            Fetch all
          </Button>
        ) : overview || repositoryExpected ? (
          <div className={cn("flex items-center", !overview && "invisible")}>
            <SyncButton
              controls={controls}
              action="fetch"
              label="Fetch"
              icon={CloudDownload}
            />
            <SyncButton
              controls={controls}
              action="pull"
              label="Pull"
              icon={ArrowDownToLine}
              disabled={!overview?.upstream}
              tooltip={overview?.upstream ? undefined : "No upstream branch."}
            />
            <SyncButton
              controls={controls}
              action="push"
              label={publish ? "Publish" : "Push"}
              labels={["Push", "Publish"]}
              icon={ArrowUpFromLine}
              disabled={!overview?.remotes.length || overview.detached}
              tooltip={
                overview?.remotes.length ? undefined : "Add a remote first."
              }
            />
          </div>
        ) : null}
        {!all && overview ? (
          <WorkspaceGitUndoButton controls={controls} overview={overview} />
        ) : null}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Refresh Git"
          disabled={controls.busy}
          onClick={() => void controls.refresh()}
          className="ml-auto"
        >
          <RefreshCw
            className={cn(
              "size-3.5",
              (all ? controls.repositoriesStatusLoading : controls.loading) &&
                "animate-spin",
            )}
          />
        </Button>
      </div>
    </div>
  );
};
