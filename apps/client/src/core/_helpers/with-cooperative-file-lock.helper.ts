import { randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { readProcessStartTimes } from "./read-process-start-time.helper.ts";

const LOCK_SUFFIX = ".machdoch.lock";
const OWNER_DIRECTORY_PREFIX = "owner.";
const OWNER_FILE_NAME = "owner.json";
const LOCK_RETRY_DELAY_MS = 20;
const LOCK_TIMEOUT_MS = 10_000;
const STALE_LOCK_AGE_MS = 120_000;
const TRANSIENT_WINDOWS_ERROR_CODES = new Set(["EACCES", "EPERM", "EBUSY"]);
const LOCK_CLEANUP_RETRY_TIMEOUT_MS = 2_000;
const DEFERRED_RELEASE_RETRY_DELAY_MS = 1_000;
const PROCESS_START_TOLERANCE_MS = 5_000;

interface FileLockOwner {
  token: string;
  pid: number;
  acquiredAt?: string;
  description?: string;
}

interface ObservedFileLockOwner extends FileLockOwner {
  ownerPath: string;
}

export interface CooperativeFileLockOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  staleLockAgeMs?: number;
  ownerDescription?: string;
}

export interface CooperativeFileLockInspection {
  lockPath: string;
  state: "unlocked" | "initializing" | "active" | "orphaned" | "stale";
  staleAfterMs: number;
  ageMs?: number;
  owner?: {
    token: string;
    pid: number;
    processAlive: boolean;
    acquiredAt?: string;
    description?: string;
  };
}

const wait = async (delayMs: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
};

const getErrorCode = (error: unknown): string => {
  return typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : "";
};

const loadOwnerRecord = async (
  ownerPath: string,
): Promise<FileLockOwner | null> => {
  try {
    const parsed = JSON.parse(
      await readFile(join(ownerPath, OWNER_FILE_NAME), "utf8"),
    ) as Partial<FileLockOwner>;
    return typeof parsed.token === "string" &&
      Number.isSafeInteger(parsed.pid) &&
      (parsed.pid ?? 0) > 0
      ? {
          token: parsed.token,
          pid: parsed.pid as number,
          ...(typeof parsed.acquiredAt === "string"
            ? { acquiredAt: parsed.acquiredAt }
            : {}),
          ...(typeof parsed.description === "string"
            ? { description: parsed.description }
            : {}),
        }
      : null;
  } catch {
    return null;
  }
};

const loadObservedOwner = async (
  lockPath: string,
): Promise<ObservedFileLockOwner | null> => {
  const entries = await readdir(lockPath, { withFileTypes: true }).catch(
    () => [],
  );

  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      !entry.name.startsWith(OWNER_DIRECTORY_PREFIX)
    ) {
      continue;
    }

    const token = entry.name.slice(OWNER_DIRECTORY_PREFIX.length);
    const ownerPath = join(lockPath, entry.name);
    const owner = await loadOwnerRecord(ownerPath);
    if (owner?.token === token) {
      return { ...owner, ownerPath };
    }
  }

  return null;
};

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return getErrorCode(error) !== "ESRCH";
  }
};

const getAcquiredAtMs = (owner: FileLockOwner): number =>
  owner.acquiredAt ? Date.parse(owner.acquiredAt) : Number.NaN;

const isOldLock = (owner: FileLockOwner, staleLockAgeMs: number): boolean =>
  Date.now() - getAcquiredAtMs(owner) >= staleLockAgeMs;

const findOwnersWithReusedPid = async (
  owners: readonly FileLockOwner[],
): Promise<Set<string>> => {
  const startTimes = await readProcessStartTimes(
    owners.map((owner) => owner.pid),
  );
  return new Set(
    owners
      .filter(
        (owner) =>
          (startTimes.get(owner.pid) ?? 0) >
          getAcquiredAtMs(owner) + PROCESS_START_TOLERANCE_MS,
      )
      .map((owner) => owner.token),
  );
};

const isOwnerRunning = async (
  owner: FileLockOwner,
  staleLockAgeMs: number,
  verifiedOwnerTokens?: Set<string>,
): Promise<boolean> => {
  if (!isProcessAlive(owner.pid)) {
    return false;
  }
  if (
    verifiedOwnerTokens?.has(owner.token) ||
    !isOldLock(owner, staleLockAgeMs)
  ) {
    return true;
  }
  if ((await findOwnersWithReusedPid([owner])).has(owner.token)) {
    return false;
  }
  verifiedOwnerTokens?.add(owner.token);
  return true;
};

const createQuarantinePath = (lockPath: string, token: string): string => {
  return `${lockPath}.quarantine.${process.pid}.${token}.${randomUUID()}`;
};

const removeQuarantinedOwner = async (quarantinePath: string): Promise<void> => {
  await rm(quarantinePath, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: LOCK_RETRY_DELAY_MS,
  }).catch(() => undefined);
};

const createOwnedDirectoryCandidate = async (
  targetPath: string,
  token: string,
  description?: string,
): Promise<string> => {
  const candidatePath = `${targetPath}.candidate.${process.pid}.${token}.${randomUUID()}`;
  await mkdir(candidatePath);
  try {
    await populateOwnedDirectory(candidatePath, token, description);
    return candidatePath;
  } catch (error) {
    await rm(candidatePath, { recursive: true, force: true }).catch(
      () => undefined,
    );
    throw error;
  }
};

const cleanupStaleCandidates = async (
  lockPath: string,
  staleLockAgeMs: number,
): Promise<void> => {
  const entries = await readdir(dirname(lockPath), {
    withFileTypes: true,
  }).catch(() => []);
  const candidateMarker = `${LOCK_SUFFIX}.candidate.`;
  const quarantineMarker = `${LOCK_SUFFIX}.quarantine.`;

  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isDirectory() && entry.name.includes(quarantineMarker),
      )
      .map(async (entry) => {
        const quarantinePath = join(dirname(lockPath), entry.name);
        const metadata = await stat(quarantinePath).catch(() => null);
        if (metadata && Date.now() - metadata.mtimeMs >= staleLockAgeMs) {
          await removeQuarantinedOwner(quarantinePath);
        }
      }),
  );

  await Promise.all(
    entries
      .filter(
        (entry) => entry.isDirectory() && entry.name.includes(candidateMarker),
      )
      .map(async (entry) => {
        const candidatePath = join(dirname(lockPath), entry.name);
        const owner = await loadObservedOwner(candidatePath);
        const metadata = await stat(
          owner ? join(owner.ownerPath, OWNER_FILE_NAME) : candidatePath,
        ).catch(() => null);

        if (
          !metadata ||
          Date.now() - metadata.mtimeMs < staleLockAgeMs ||
          (owner && (await isOwnerRunning(owner, staleLockAgeMs)))
        ) {
          return;
        }

        await rm(candidatePath, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: LOCK_RETRY_DELAY_MS,
        }).catch(() => undefined);
      }),
  );
};

const populateOwnedDirectory = async (
  parentPath: string,
  token: string,
  description?: string,
): Promise<void> => {
  const ownerPath = join(parentPath, `${OWNER_DIRECTORY_PREFIX}${token}`);
  await mkdir(ownerPath);
  await writeFile(
    join(ownerPath, OWNER_FILE_NAME),
    JSON.stringify({
      token,
      pid: process.pid,
      acquiredAt: new Date().toISOString(),
      ...(description ? { description } : {}),
    } satisfies FileLockOwner),
    { encoding: "utf8", flag: "wx" },
  );
};

const targetExists = async (path: string): Promise<boolean> => {
  return stat(path).then(
    () => true,
    (error: unknown) => {
      if (getErrorCode(error) === "ENOENT") {
        return false;
      }
      if (TRANSIENT_WINDOWS_ERROR_CODES.has(getErrorCode(error))) {
        return true;
      }
      throw error;
    },
  );
};

const removeCanonicalIfEmpty = async (lockPath: string): Promise<boolean> => {
  const startedAt = Date.now();

  while (true) {
    try {
      await rmdir(lockPath);
      return true;
    } catch (error) {
      const code = getErrorCode(error);

      if (code === "ENOENT") {
        return true;
      }
      if (["ENOTEMPTY", "EEXIST"].includes(code)) {
        return false;
      }
      if (
        TRANSIENT_WINDOWS_ERROR_CODES.has(code) &&
        Date.now() - startedAt < LOCK_CLEANUP_RETRY_TIMEOUT_MS
      ) {
        await wait(LOCK_RETRY_DELAY_MS);
        continue;
      }
      throw error;
    }
  }
};

const quarantineAbandonedLock = async (
  lockPath: string,
  staleLockAgeMs: number,
  verifiedOwnerTokens: Set<string>,
): Promise<void> => {
  const owner = await loadObservedOwner(lockPath);
  if (!owner) {
    const entries = await readdir(lockPath, { withFileTypes: true }).catch(
      () => [],
    );
    const malformedOwnerEntries = entries.filter(
      (entry) =>
        entry.isDirectory() && entry.name.startsWith(OWNER_DIRECTORY_PREFIX),
    );

    for (const entry of malformedOwnerEntries) {
      const stalePath = join(lockPath, entry.name);
      const staleMetadata = await stat(join(stalePath, OWNER_FILE_NAME)).catch(
        () => stat(stalePath).catch(() => null),
      );
      if (
        !staleMetadata ||
        Date.now() - staleMetadata.mtimeMs < staleLockAgeMs
      ) {
        continue;
      }

      const token = entry.name.slice(OWNER_DIRECTORY_PREFIX.length);
      const quarantinePath = createQuarantinePath(lockPath, token);
      try {
        // The exact malformed owner child is the compare-and-swap target. A
        // fresh valid owner has a different token-named path and cannot be
        // removed by a delayed stale-lock contender.
        await rename(stalePath, quarantinePath);
      } catch (error) {
        if (getErrorCode(error) === "ENOENT") continue;
        if (TRANSIENT_WINDOWS_ERROR_CODES.has(getErrorCode(error))) continue;
        throw error;
      }
      await removeCanonicalIfEmpty(lockPath);
      await removeQuarantinedOwner(quarantinePath);
    }

    const metadata = await stat(lockPath).catch(() => null);
    if (metadata && Date.now() - metadata.mtimeMs >= staleLockAgeMs) {
      // Non-recursive removal reaps only a genuinely empty abandoned lock. It
      // leaves unknown contents untouched rather than treating them as ours.
      await removeCanonicalIfEmpty(lockPath);
    }
    return;
  }

  if (await isOwnerRunning(owner, staleLockAgeMs, verifiedOwnerTokens)) {
    return;
  }

  const quarantinePath = createQuarantinePath(lockPath, owner.token);
  try {
    // The token in the source path is the compare-and-swap condition. A
    // delayed contender for an old token cannot move a new owner's child.
    await rename(owner.ownerPath, quarantinePath);
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") {
      return;
    }
    const currentOwner = await loadObservedOwner(lockPath);
    if (currentOwner?.token !== owner.token || currentOwner.pid !== owner.pid) {
      return;
    }
    if (["EACCES", "EPERM", "EBUSY"].includes(getErrorCode(error))) {
      return;
    }
    throw error;
  }

  await removeCanonicalIfEmpty(lockPath);
  await removeQuarantinedOwner(quarantinePath);
};

const inspectLock = async (
  lockPath: string,
  staleAfterMs: number,
  verifiedOwnerTokens: Set<string>,
): Promise<CooperativeFileLockInspection> => {
  const lockMetadata = await stat(lockPath).catch((error: unknown) => {
    if (getErrorCode(error) === "ENOENT") return null;
    throw error;
  });
  if (!lockMetadata) {
    return { lockPath, state: "unlocked", staleAfterMs };
  }

  const owner = await loadObservedOwner(lockPath);
  if (!owner) {
    const ageMs = Math.max(0, Date.now() - lockMetadata.mtimeMs);
    return {
      lockPath,
      state: ageMs >= staleAfterMs ? "stale" : "initializing",
      staleAfterMs,
      ageMs,
    };
  }

  const ownerMetadata = await stat(
    join(owner.ownerPath, OWNER_FILE_NAME),
  ).catch(() => null);
  const ageMs = Math.max(
    0,
    Date.now() - (ownerMetadata?.mtimeMs ?? lockMetadata.mtimeMs),
  );
  const processAlive = await isOwnerRunning(
    owner,
    staleAfterMs,
    verifiedOwnerTokens,
  );
  return {
    lockPath,
    state: processAlive ? "active" : "orphaned",
    staleAfterMs: processAlive ? staleAfterMs : 0,
    ageMs,
    owner: {
      token: owner.token,
      pid: owner.pid,
      processAlive,
      ...(owner.acquiredAt ? { acquiredAt: owner.acquiredAt } : {}),
      ...(owner.description ? { description: owner.description } : {}),
    },
  };
};

/** Inspects many locks with a single query for the processes that own them. */
export const inspectCooperativeFileLocks = async (
  destinations: readonly string[],
): Promise<CooperativeFileLockInspection[]> => {
  const lockPaths = destinations.map(
    (destination) => `${destination}${LOCK_SUFFIX}`,
  );
  const owners = await Promise.all(lockPaths.map(loadObservedOwner));
  const oldOwners = owners
    .filter((owner) => owner !== null)
    .filter(
      (owner) =>
        isProcessAlive(owner.pid) && isOldLock(owner, STALE_LOCK_AGE_MS),
    );
  const reusedPidTokens = await findOwnersWithReusedPid(oldOwners);
  const verifiedOwnerTokens = new Set(
    oldOwners
      .map((owner) => owner.token)
      .filter((token) => !reusedPidTokens.has(token)),
  );
  return Promise.all(
    lockPaths.map((lockPath) =>
      inspectLock(lockPath, STALE_LOCK_AGE_MS, verifiedOwnerTokens),
    ),
  );
};

export const inspectCooperativeFileLock = async (
  destination: string,
): Promise<CooperativeFileLockInspection> =>
  inspectLock(`${destination}${LOCK_SUFFIX}`, STALE_LOCK_AGE_MS, new Set());

const formatLockTimeout = (
  inspection: CooperativeFileLockInspection,
  timeoutMs: number,
): string => {
  const prefix = `Timed out after ${timeoutMs}ms waiting for configuration lock ${inspection.lockPath}.`;
  const owner = inspection.owner;
  if (inspection.state === "active" && owner) {
    return (
      `${prefix} Lock is actively owned by PID ${owner.pid}` +
      `${owner.description ? ` (${owner.description})` : ""}` +
      `${owner.acquiredAt ? ` since ${owner.acquiredAt}` : ""}; ` +
      "another Machdoch operation is still running."
    );
  }
  if (inspection.state === "orphaned" && owner) {
    return (
      `${prefix} Owner PID ${owner.pid} is no longer running; ` +
      "the orphaned lock could not be quarantined. Retry the operation and run " +
      "`machdoch provider-sync doctor` if it persists."
    );
  }
  if (inspection.state === "stale") {
    return (
      `${prefix} The lock appears stale but could not be quarantined; ` +
      "retry the operation and run `machdoch provider-sync doctor` if it persists."
    );
  }
  if (inspection.state === "initializing") {
    return (
      `${prefix} Owner metadata is not available yet; the lock may be ` +
      "initializing or may have been abandoned by a process that exited during acquisition."
    );
  }
  return `${prefix} The lock was released while diagnostics were collected; retry the operation.`;
};

export class CooperativeFileLockTimeoutError extends Error {
  readonly inspection: CooperativeFileLockInspection;

  constructor(
    inspection: CooperativeFileLockInspection,
    timeoutMs: number,
    options?: ErrorOptions,
  ) {
    super(formatLockTimeout(inspection, timeoutMs), options);
    this.name = "CooperativeFileLockTimeoutError";
    this.inspection = inspection;
  }
}

/**
 * The token-named owner directory alone identifies the lock to release. Its
 * metadata may be temporarily unreadable while another program scans it.
 */
const releaseOwnedLock = async (
  lockPath: string,
  token: string,
): Promise<void> => {
  const ownerPath = join(lockPath, `${OWNER_DIRECTORY_PREFIX}${token}`);
  const quarantinePath = createQuarantinePath(lockPath, token);
  const startedAt = Date.now();

  while (true) {
    try {
      await rename(ownerPath, quarantinePath);
      break;
    } catch (error) {
      const code = getErrorCode(error);

      if (code === "ENOENT") {
        break;
      }

      if (
        TRANSIENT_WINDOWS_ERROR_CODES.has(code) &&
        Date.now() - startedAt < LOCK_CLEANUP_RETRY_TIMEOUT_MS
      ) {
        await wait(LOCK_RETRY_DELAY_MS);
        continue;
      }
      throw error;
    }
  }
  await removeCanonicalIfEmpty(lockPath);
  await removeQuarantinedOwner(quarantinePath);
};

/**
 * A lock left behind by a live process is never reclaimed by its contenders,
 * so a release blocked by an antivirus or indexing scan has to be finished.
 */
const releaseOwnedLockInBackground = (
  lockPath: string,
  token: string,
): void => {
  setTimeout(() => {
    releaseOwnedLock(lockPath, token).catch(() =>
      releaseOwnedLockInBackground(lockPath, token),
    );
  }, DEFERRED_RELEASE_RETRY_DELAY_MS).unref();
};

/**
 * Serializes a complete read-modify-write operation with the Rust runtime.
 * The sibling directory and token-named owner protocol must stay in sync with
 * `src-tauri/src/cooperative_file_lock.rs`.
 */
export const withCooperativeFileLock = async <T>(
  destination: string,
  operation: () => Promise<T>,
  options: CooperativeFileLockOptions = {},
): Promise<T> => {
  const lockPath = `${destination}${LOCK_SUFFIX}`;
  const token = randomUUID();
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
  const staleLockAgeMs = options.staleLockAgeMs ?? STALE_LOCK_AGE_MS;
  const ownerDescription = options.ownerDescription?.trim().slice(0, 500);
  const verifiedOwnerTokens = new Set<string>();

  await mkdir(dirname(destination), { recursive: true });
  await cleanupStaleCandidates(lockPath, staleLockAgeMs);
  // Populate a private candidate before the atomic rename election. This
  // keeps the canonical lock from ever being observable without owner
  // metadata, including when a Windows process exits during acquisition.
  const candidatePath = await createOwnedDirectoryCandidate(
    lockPath,
    token,
    ownerDescription,
  );
  let acquired = false;

  try {
    while (true) {
      options.signal?.throwIfAborted();
      try {
        await rename(candidatePath, lockPath);
        acquired = true;
        break;
      } catch (error) {
        if (await targetExists(lockPath)) {
          await quarantineAbandonedLock(
            lockPath,
            staleLockAgeMs,
            verifiedOwnerTokens,
          );
          if (!(await targetExists(lockPath))) continue;
        } else if (!(await targetExists(candidatePath))) {
          throw error;
        }

        if (Date.now() - startedAt >= timeoutMs) {
          const inspection = await inspectLock(
            lockPath,
            staleLockAgeMs,
            verifiedOwnerTokens,
          );
          throw new CooperativeFileLockTimeoutError(inspection, timeoutMs, {
            cause: error,
          });
        }
        await wait(LOCK_RETRY_DELAY_MS);
      }
    }
  } finally {
    if (!acquired) {
      await rm(candidatePath, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }

  try {
    options.signal?.throwIfAborted();
    return await operation();
  } finally {
    await releaseOwnedLock(lockPath, token).catch(() =>
      releaseOwnedLockInBackground(lockPath, token),
    );
  }
};
