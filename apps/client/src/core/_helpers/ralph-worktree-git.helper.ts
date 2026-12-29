import { randomUUID } from "node:crypto";
import { access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runStreamingCommand } from "./streaming-command.js";
import { isWorkspaceLocalPath } from "../workspace-storage-paths.js";

export const RALPH_SOURCE_PATHS = [
  ".",
  ":(glob,exclude).machdoch/local",
  ":(glob,exclude).machdoch/local/**",
  ":(glob,exclude)**/.machdoch/local",
  ":(glob,exclude)**/.machdoch/local/**",
];

export const runRalphWorktreeGit = async (
  cwd: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    input?: string;
    onStdoutBytes?: (chunk: Buffer) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<string> => {
  try {
    const result = await runStreamingCommand(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "checkout.workers=0",
        ...(process.platform === "win32" ? ["-c", "core.longpaths=true"] : []),
        ...args,
      ],
      {
        cwd,
        timeoutMs: 120_000,
        maxBufferBytes: 32 * 1024 * 1024,
        normalizeOutput: false,
        ...options,
      },
    );
    return result.stdout;
  } catch (error) {
    if (
      error instanceof Error &&
      "stderr" in error &&
      typeof error.stderr === "string" &&
      error.stderr.trim()
    ) {
      throw new Error(`${error.message}\n${error.stderr.trim()}`, {
        cause: error,
      });
    }
    throw error;
  }
};

export const stageRalphSourceChanges = async (
  root: string,
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<void> => {
  const entries = await runRalphWorktreeGit(
    root,
    [
      "ls-files",
      "-t",
      "--cached",
      "--modified",
      "--others",
      "--exclude-standard",
      "-z",
    ],
    options,
  );
  const changes = new Set<string>();
  const artifacts = new Set<string>();
  for (const entry of entries.split("\0").filter(Boolean)) {
    const path = entry.slice(2);
    if (isWorkspaceLocalPath(path)) artifacts.add(path);
    else if (!entry.startsWith("H ")) changes.add(path);
  }
  if (changes.size > 0) {
    await runRalphWorktreeGit(
      root,
      [
        "--literal-pathspecs",
        "add",
        "--all",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      { ...options, input: `${[...changes].join("\0")}\0` },
    );
  }
  if (artifacts.size > 0) {
    await runRalphWorktreeGit(
      root,
      ["update-index", "--force-remove", "-z", "--stdin"],
      { ...options, input: `${[...artifacts].join("\0")}\0` },
    );
  }
};

const removeSnapshotIndex = async (indexPath: string): Promise<void> => {
  await Promise.all(
    [indexPath, `${indexPath}.lock`].map((path) => rm(path, { force: true })),
  );
};

export const snapshotRalphWorktree = async (
  root: string,
  retainedIndexPath?: string,
): Promise<string> => {
  const indexPath =
    retainedIndexPath ?? join(tmpdir(), `ralph-index-${randomUUID()}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexPath };
  const isRetained =
    retainedIndexPath !== undefined &&
    (await access(indexPath).then(
      () => true,
      () => false,
    ));
  try {
    await runRalphWorktreeGit(root, ["read-tree", "--reset", "HEAD"], { env });
    if (retainedIndexPath !== undefined && !isRetained) {
      await runRalphWorktreeGit(root, ["update-index", "-q", "--refresh"], {
        env,
      });
    }
    await stageRalphSourceChanges(root, { env });
    const tree = await runRalphWorktreeGit(root, ["write-tree"], { env });
    if (retainedIndexPath === undefined) await removeSnapshotIndex(indexPath);
    return tree.trim();
  } catch (error) {
    await removeSnapshotIndex(indexPath);
    throw error;
  }
};

export const commitRalphSnapshot = async (
  root: string,
  tree: string,
  parents: readonly string[],
): Promise<string> =>
  (
    await runRalphWorktreeGit(
      root,
      [
        "commit-tree",
        tree,
        ...parents.flatMap((parent) => ["-p", parent]),
        "-m",
        "RALPH workspace snapshot",
      ],
      {
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "RALPH",
          GIT_AUTHOR_EMAIL: "ralph@machdoch.local",
          GIT_COMMITTER_NAME: "RALPH",
          GIT_COMMITTER_EMAIL: "ralph@machdoch.local",
        },
      },
    )
  ).trim();
