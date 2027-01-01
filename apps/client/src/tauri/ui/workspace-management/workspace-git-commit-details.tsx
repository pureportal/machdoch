import { CopyContextMenu } from "@machdoch/media-studio/tauri/ui/components/ui/copy-context-menu.js";
import { LoaderCircle, RotateCcw } from "lucide-react";
import { useRef, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type {
  WorkspaceGitCommitDetail,
  WorkspaceGitCommitFile,
  WorkspaceGitGraphCommit,
  WorkspaceGitOverview,
  WorkspaceGitPatch,
} from "../runtime";
import {
  loadCachedWorkspaceGitCommit,
  useWorkspaceGitCommit,
} from "./use-workspace-git-graph";
import { WorkspaceGitPatchView } from "./workspace-git-diff";
import { WorkspaceGitLineStats } from "./workspace-git-line-stats";
import { formatWorkspaceGitTime } from "./workspace-git-time";

const FILE_TONES: Record<string, string> = {
  A: "text-emerald-300",
  D: "text-rose-300",
  M: "text-amber-300",
  T: "text-violet-300",
};

interface OpenedFile {
  path: string;
  patch: WorkspaceGitPatch | null;
  error: string | null;
}

const FileRow = ({
  file,
  selected,
  opening,
  onSelect,
  onPrefetch,
}: {
  file: WorkspaceGitCommitFile;
  selected: boolean;
  opening: boolean;
  onSelect: () => void;
  onPrefetch: () => void;
}): JSX.Element => (
  <li>
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left outline-none hover:bg-(--app-hover) focus-visible:ring-1 focus-visible:ring-sky-500/70",
        (selected || opening) && "bg-sky-500/15 hover:bg-sky-500/20",
      )}
    >
      {opening ? (
        <LoaderCircle
          aria-label="Loading diff"
          className="size-3 shrink-0 animate-spin text-slate-500"
        />
      ) : (
        <code
          aria-hidden="true"
          className={cn(
            "w-3 shrink-0 text-center text-xs leading-3 font-semibold",
            FILE_TONES[file.status] ?? "text-slate-400",
          )}
        >
          {file.status}
        </code>
      )}
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-300">
        {file.path}
      </span>
      <WorkspaceGitLineStats
        additions={file.additions}
        deletions={file.deletions}
        blocks
      />
    </button>
  </li>
);

const CommitFiles = ({
  overview,
  commit,
  base,
  detail,
}: {
  overview: WorkspaceGitOverview;
  commit: string;
  base?: string;
  detail: WorkspaceGitCommitDetail;
}): JSX.Element => {
  const [opened, setOpened] = useState<OpenedFile | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const requestedPathRef = useRef<string | null>(null);

  const loadFile = (relativePath: string): Promise<WorkspaceGitCommitDetail> =>
    loadCachedWorkspaceGitCommit(
      overview.workspaceRoot,
      overview.repositoryRoot,
      commit,
      { base, relativePath },
    );

  const toggleFile = (path: string): void => {
    if (opened?.path === path) {
      requestedPathRef.current = null;
      setOpeningPath(null);
      setOpened(null);
      return;
    }
    const show = (file: Omit<OpenedFile, "path">): void => {
      if (requestedPathRef.current !== path) return;
      setOpeningPath(null);
      setOpened({ path, ...file });
    };
    requestedPathRef.current = path;
    setOpeningPath(path);
    loadFile(path).then(
      (loaded) => show({ patch: loaded.patch ?? null, error: null }),
      (failure: unknown) =>
        show({
          patch: null,
          error: failure instanceof Error ? failure.message : String(failure),
        }),
    );
  };

  return (
    <div className="space-y-3">
      <ul aria-label="Changed files" className="space-y-px">
        {detail.files.map((entry) => (
          <FileRow
            key={entry.path}
            file={entry}
            selected={entry.path === opened?.path}
            opening={entry.path === openingPath}
            onSelect={() => toggleFile(entry.path)}
            onPrefetch={() => void loadFile(entry.path).catch(() => undefined)}
          />
        ))}
        {detail.filesTruncated ? (
          <li className="px-2 text-[11px] text-slate-500">
            Showing {detail.files.length} files
          </li>
        ) : null}
      </ul>
      {opened?.error ? (
        <p role="alert" className="text-xs text-red-300">
          {opened.error}
        </p>
      ) : opened?.patch ? (
        <WorkspaceGitPatchView patch={opened.patch} label={opened.path} />
      ) : null}
    </div>
  );
};

export const WorkspaceGitChangedFiles = ({
  overview,
  commit,
  base,
}: {
  overview: WorkspaceGitOverview;
  commit: string;
  base: string;
}): JSX.Element => {
  const { detail, error } = useWorkspaceGitCommit(overview, commit, base);
  if (error) {
    return (
      <p role="alert" className="text-xs text-red-300">
        {error}
      </p>
    );
  }
  if (!detail) {
    return (
      <div role="status" aria-label="Loading changed files" className="py-2">
        <LoaderCircle className="size-4 animate-spin text-slate-500" />
      </div>
    );
  }
  return (
    <CommitFiles
      key={`${commit}:${base}`}
      overview={overview}
      commit={commit}
      base={base}
      detail={detail}
    />
  );
};

export const WorkspaceGitCommitDetails = ({
  overview,
  commit,
  detail,
  error,
  resetBranch,
  busy,
  actions,
  onReset,
}: {
  overview: WorkspaceGitOverview;
  commit: WorkspaceGitGraphCommit;
  detail: WorkspaceGitCommitDetail | null;
  error: string | null;
  resetBranch: string | null;
  busy: boolean;
  actions?: JSX.Element;
  onReset: () => void;
}): JSX.Element => {
  const body = detail?.message.split("\n").slice(1).join("\n").trim();
  return (
    <div className="min-w-0 flex-1 space-y-3 py-2 pr-2 pl-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <CopyContextMenu
          values={[
            { label: "Copy commit hash", value: commit.hash },
            { label: "Copy subject", value: commit.subject },
          ]}
        >
          <code className="text-sky-300">{commit.hash.slice(0, 12)}</code>
        </CopyContextMenu>
        <span>{commit.author}</span>
        <time
          dateTime={commit.authoredAt}
          title={new Date(commit.authoredAt).toLocaleString()}
        >
          {formatWorkspaceGitTime(commit.authoredAt)}
        </time>
        {commit.parents.length > 1 ? <span>Merge</span> : null}
        <span className="flex-1" />
        {actions}
        {resetBranch ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={onReset}
          >
            <RotateCcw />
            Reset {resetBranch} here
          </Button>
        ) : null}
      </div>
      {body ? (
        <p className="whitespace-pre-wrap text-xs text-slate-300">{body}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
      {detail ? (
        <CommitFiles overview={overview} commit={commit.hash} detail={detail} />
      ) : null}
    </div>
  );
};
