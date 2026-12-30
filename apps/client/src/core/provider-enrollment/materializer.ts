import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import type { AgentCliProvider } from "../runtime-contract.generated.js";
import { getUserConfigPath } from "../env.js";
import { materializeManagedSkills } from "../managed-skill-delivery.js";
import type {
  FrozenInstructionSet,
  InstructionDeliveryPlan,
} from "../instruction-system/types.js";
import {
  assertNativeSubagentInstructionDelivery,
  createInstructionDeliveryPlan,
} from "../instruction-system/delivery.js";
import { supportsNativeSubagentInstructionDelivery } from "../instruction-system/subagents.js";
import { renderInstructionTransportPayload } from "../mcp/initialization-instructions.js";
import {
  writeFileAtomically,
  writeJsonAtomically,
} from "../_helpers/write-file-atomically.helper.js";
import { readStableRegularFile as readStableRegularFileBytes } from "../_helpers/read-stable-regular-file.helper.js";
import { probeProviderCli } from "./capability-registry.js";
import { linkCodexAuthentication } from "./codex-authentication.js";
import {
  canUseClaudeBareMode,
  createCliInstructionCapabilityFromProbe,
  UNAVAILABLE_CLI_MECHANISM,
} from "./instruction-delivery-preflight.js";
import { summarizeEnrollmentCoverage } from "./coverage-ledger.js";
import { renderIsolatedCopilotState } from "./copilot-state.js";
import { compareCanonicalStrings, sha256 } from "@machdoch/model-runtime/digests";
import { projectMcpForProvider } from "./mcp-projector.js";
import type { MachdochCliLaunch } from "./machdoch-cli-launch.js";
import type { LocalMcpEndpoint } from "../local-mcp/http.js";
import { quoteTomlKey, renderCodexMcpToml } from "./toml.js";
import {
  PROVIDER_ENROLLMENT_MANIFEST_SCHEMA_VERSION,
  type EnrollmentDisposalResult,
  type EnrollmentCoverageEntry,
  type EnrollmentManifest,
  type MaterializedInstructionDelivery,
  type MaterializedCliEnrollment,
  type McpProjection,
  type ProviderProbeResult,
} from "./types.js";

const SESSION_ROOT_PREFIX = "machdoch-instruction-run-";
const SESSION_MARKER_NAME = ".machdoch-instruction-session.json";
const SESSION_MARKER_SCHEMA_VERSION = 3;
const STALE_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const STARTUP_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
let startupCleanup:
  | { directory: string; completedAt: number; pending?: Promise<void> }
  | undefined;
const SESSION_REMOVAL_RETRY_DELAYS_MS = [50, 100, 200, 400, 800] as const;
const PROVIDER_CAPABILITY_PROBE_ATTEMPTS = 3;
const MAX_SESSION_MARKER_BYTES = 16 * 1024;
const MAX_PROVIDER_STATE_BYTES = 4 * 1024 * 1024;
const MAX_COPILOT_WORKSPACE_MCP_FILES = 256;
const MAX_COPILOT_WORKSPACE_MCP_SERVERS = 512;
const MAX_COPILOT_DISABLE_MCP_ARGUMENT_BYTES = 16 * 1024;
const hasInvalidCopilotMcpServerNameCharacter = (value: string): boolean =>
  [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return (
      codePoint === undefined ||
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      character === "}"
    );
  });

interface MaterializeCliEnrollmentParams {
  appReadOnly?: boolean;
  provider: AgentCliProvider;
  executable: string;
  runId: string;
  workspaceRoot: string;
  resolution: FrozenInstructionSet;
  deliveryPlan: InstructionDeliveryPlan;
  nativeSubagents?: boolean;
  runtimeSystemInstructions: string;
  machdochCliLaunch: MachdochCliLaunch;
  localMcp?: LocalMcpEndpoint;
  localMcpOnly?: boolean;
  skipUnreachableMcpServers?: boolean;
  /** Lasting folder for the provider's conversation transcripts. */
  providerSessionStore?: string;
}

interface RenderedEnrollmentFiles {
  args: string[];
  env: NodeJS.ProcessEnv;
  route: MaterializedInstructionDelivery["transportRoute"];
  files: EnrollmentManifest["renderedFiles"];
}

const getEnrollmentDirectory = (): string =>
  resolve(dirname(getUserConfigPath()), "instruction-runs");

const isContainedTemporarySession = async (
  path: string,
  directory: string,
): Promise<boolean> => {
  const canonicalDirectory = await realpath(directory);
  const canonicalPath = await realpath(path).catch(() => resolve(path));
  const rel = relative(canonicalDirectory, canonicalPath);
  return (
    basename(canonicalPath).startsWith(SESSION_ROOT_PREFIX) &&
    rel.length > 0 &&
    dirname(rel) === "." &&
    !isAbsolute(rel)
  );
};

const readStableRegularFile = async (
  path: string,
  maxBytes: number,
  label: string,
): Promise<Buffer | undefined> =>
  readStableRegularFileBytes(path, {
    maxBytes,
    messages: {
      invalid: (targetPath, limit) =>
        `${label} must be a regular, unlinked file no larger than ${limit} bytes: ${targetPath}`,
      changedBeforeOpen: (targetPath) =>
        `${label} changed before it could be opened safely: ${targetPath}`,
      changedWhileReading: (targetPath) =>
        `${label} changed while it was being read: ${targetPath}`,
    },
  });

const decodeStrictUtf8 = (content: Uint8Array, label: string): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true })
      .decode(content)
      .replace(/^\uFEFF/u, "");
  } catch (error) {
    throw new Error(`${label} is not valid UTF-8.`, { cause: error });
  }
};

interface InstructionSessionMarker {
  schemaVersion: typeof SESSION_MARKER_SCHEMA_VERSION;
  kind: "machdoch-instruction-run";
  runId: string;
  rootPath: string;
  ownerProcessId: number;
  createdAt: string;
  state: "active" | "cleanup-pending";
}

const readValidSessionMarker = async (
  path: string,
): Promise<InstructionSessionMarker | undefined> => {
  try {
    const rootMetadata = await lstat(path);
    if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
      return undefined;
    }
    const content = await readStableRegularFile(
      join(path, SESSION_MARKER_NAME),
      MAX_SESSION_MARKER_BYTES,
      "Machdoch session marker",
    );
    if (content === undefined) return undefined;
    const parsed = JSON.parse(
      decodeStrictUtf8(content, "Machdoch session marker"),
    ) as Record<string, unknown>;
    if (
      parsed.schemaVersion !== SESSION_MARKER_SCHEMA_VERSION ||
      parsed.kind !== "machdoch-instruction-run" ||
      typeof parsed.runId !== "string" ||
      parsed.runId.length === 0 ||
      parsed.rootPath !== path ||
      typeof parsed.createdAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.createdAt)) ||
      (parsed.state !== "active" && parsed.state !== "cleanup-pending")
    ) {
      return undefined;
    }
    if (
      !Number.isSafeInteger(parsed.ownerProcessId) ||
      Number(parsed.ownerProcessId) <= 0
    ) {
      return undefined;
    }
    return {
      schemaVersion: SESSION_MARKER_SCHEMA_VERSION,
      kind: "machdoch-instruction-run",
      runId: parsed.runId,
      rootPath: path,
      ownerProcessId: Number(parsed.ownerProcessId),
      createdAt: parsed.createdAt,
      state: parsed.state,
    };
  } catch {
    return undefined;
  }
};

const processMayStillBeRunning = (processId: number): boolean => {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

const writeSessionMarker = async (
  marker: InstructionSessionMarker,
): Promise<void> => {
  const markerPath = join(marker.rootPath, SESSION_MARKER_NAME);
  await writeJsonAtomically(markerPath, marker);
  await chmod(markerPath, 0o600).catch(() => undefined);
};

const getErrorCode = (error: unknown): string | undefined =>
  typeof (error as NodeJS.ErrnoException).code === "string"
    ? (error as NodeJS.ErrnoException).code
    : undefined;

const TRANSIENT_SESSION_REMOVAL_ERROR_CODES = new Set([
  "EACCES",
  "EBUSY",
  "EMFILE",
  "ENFILE",
  "ENOTEMPTY",
  "EPERM",
]);

const removeSessionEntry = async (path: string): Promise<void> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch (error) {
      const errorCode = getErrorCode(error);
      const retryDelay = SESSION_REMOVAL_RETRY_DELAYS_MS[attempt];
      if (
        !errorCode ||
        !TRANSIENT_SESSION_REMOVAL_ERROR_CODES.has(errorCode) ||
        retryDelay === undefined
      ) {
        throw error;
      }
      await new Promise<void>((resolveDelay) =>
        setTimeout(resolveDelay, retryDelay),
      );
    }
  }
};

const removeSessionRootOnce = async (
  path: string,
  directory: string,
): Promise<EnrollmentDisposalResult> => {
  if (!(await isContainedTemporarySession(path, directory))) {
    throw new Error(
      `Refusing to remove an invalid temporary session root: ${path}`,
    );
  }
  const marker = await readValidSessionMarker(path);
  if (!marker) {
    const metadata = await lstat(path).catch((error: unknown) => {
      if (getErrorCode(error) === "ENOENT") return undefined;
      throw error;
    });
    if (!metadata) return { status: "removed" };
    throw new Error(
      `Refusing to remove an unmarked temporary session root: ${path}`,
    );
  }
  const cleanupMarker: InstructionSessionMarker = {
    ...marker,
    state: "cleanup-pending",
  };
  if (marker.state !== "cleanup-pending") {
    await writeSessionMarker(cleanupMarker);
  }
  const before = await lstat(path).catch((error: unknown) => {
    if (getErrorCode(error) === "ENOENT") return undefined;
    throw error;
  });
  if (!before) return { status: "removed" };
  if (
    before.isSymbolicLink() ||
    !before.isDirectory() ||
    !(await isContainedTemporarySession(path, directory))
  ) {
    throw new Error(`Temporary session root changed before cleanup: ${path}`);
  }
  try {
    const entries = await readdir(path, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name !== SESSION_MARKER_NAME) {
        await removeSessionEntry(join(path, entry.name));
      }
    }
    await removeSessionEntry(join(path, SESSION_MARKER_NAME));
    await removeSessionEntry(path);
    return { status: "removed" };
  } catch (error) {
    const errorCode = getErrorCode(error);
    if (errorCode === "ENOENT") return { status: "removed" };
    if (errorCode && TRANSIENT_SESSION_REMOVAL_ERROR_CODES.has(errorCode)) {
      return { status: "deferred", errorCode };
    }
    throw error;
  }
};

const sessionRootRemovalPromises = new Map<
  string,
  Promise<EnrollmentDisposalResult>
>();

const removeSessionRoot = (
  path: string,
  directory: string,
): Promise<EnrollmentDisposalResult> => {
  const existingRemoval = sessionRootRemovalPromises.get(path);
  if (existingRemoval) return existingRemoval;
  const removal = removeSessionRootOnce(path, directory).finally(() => {
    if (sessionRootRemovalPromises.get(path) === removal) {
      sessionRootRemovalPromises.delete(path);
    }
  });
  sessionRootRemovalPromises.set(path, removal);
  return removal;
};

export const cleanupStaleEnrollmentArtifacts = async (
  now = Date.now(),
  directory = getEnrollmentDirectory(),
): Promise<void> => {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(SESSION_ROOT_PREFIX)) {
      continue;
    }
    const path = join(directory, entry.name);
    const metadata = await lstat(path).catch(() => undefined);
    if (!metadata || !metadata.isDirectory() || metadata.isSymbolicLink()) {
      continue;
    }
    const marker = await readValidSessionMarker(path);
    if (!marker) continue;
    const cleanupPending = marker.state === "cleanup-pending";
    if (
      !cleanupPending &&
      (now - metadata.mtimeMs < STALE_SESSION_MAX_AGE_MS ||
        processMayStillBeRunning(marker.ownerProcessId))
    ) {
      continue;
    }
    await removeSessionRoot(path, directory).catch(() => undefined);
  }
};

const cleanupBeforeEnrollment = async (directory: string): Promise<void> => {
  const now = Date.now();
  if (startupCleanup?.directory === directory) {
    if (startupCleanup.pending) return startupCleanup.pending;
    if (
      now >= startupCleanup.completedAt &&
      now - startupCleanup.completedAt < STARTUP_CLEANUP_INTERVAL_MS
    )
      return;
  }
  const cleanup: NonNullable<typeof startupCleanup> = {
    directory,
    completedAt: -Infinity,
  };
  startupCleanup = cleanup;
  cleanup.pending = cleanupStaleEnrollmentArtifacts(now, directory);
  try {
    await cleanup.pending;
    cleanup.completedAt = Date.now();
  } finally {
    delete cleanup.pending;
  }
};

const writePrivateFile = async (
  path: string,
  content: string,
): Promise<string> => {
  await writeFileAtomically(path, content);
  await chmod(path, 0o600).catch(() => undefined);
  return sha256(content);
};

const copyStableProviderStateFile = async (
  source: string,
  target: string,
  label: string,
  expectedDigest?: string,
  transform?: (content: Buffer) => Buffer | string,
): Promise<boolean> => {
  const content = await readStableRegularFile(
    source,
    MAX_PROVIDER_STATE_BYTES,
    `${label} state`,
  );
  if (content === undefined) return false;
  const observedDigest = sha256(content);
  if (expectedDigest !== undefined && observedDigest !== expectedDigest) {
    throw new Error(`${label} state changed after instruction-plan review.`);
  }
  await writeFileAtomically(target, transform?.(content) ?? content);
  await chmod(target, 0o600).catch(() => undefined);
  return true;
};

const isOptionalProviderStateError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "EACCES" || code === "EPERM";
};

const copyCopilotAuthentication = async (
  copilotHome: string,
): Promise<void> => {
  const sourceHome =
    process.env.COPILOT_HOME?.trim() || join(homedir(), ".copilot");
  const source = join(sourceHome, "config.json");
  try {
    const copied = await copyStableProviderStateFile(
      source,
      join(copilotHome, "config.json"),
      "Copilot",
      undefined,
      (content) =>
        renderIsolatedCopilotState(
          decodeStrictUtf8(content, "Copilot internal state"),
        ),
    );
    void copied;
  } catch (error) {
    if (!isOptionalProviderStateError(error)) {
      throw error;
    }
  }
};

const readCopilotWorkspaceMcpNames = async (
  workspaceRoot: string,
  projectedNames: ReadonlySet<string>,
): Promise<string[]> => {
  const names = new Set<string>();
  const canonicalWorkspace = resolve(workspaceRoot);
  let gitRoot: string | undefined;
  let ancestor = canonicalWorkspace;
  for (let depth = 0; depth < 128; depth += 1) {
    try {
      const marker = await lstat(join(ancestor, ".git"));
      if (
        marker.isSymbolicLink() ||
        (!marker.isDirectory() && !marker.isFile())
      ) {
        throw new Error("the Git marker is linked or not a regular path");
      }
      gitRoot = ancestor;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(
          `Copilot MCP isolation could not inspect the Git boundary at ${ancestor}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }
    const parent = dirname(ancestor);
    if (parent === ancestor) {
      break;
    }
    ancestor = parent;
  }

  let directory = canonicalWorkspace;
  let filesVisited = 0;
  let disableArgumentBytes = 0;

  while (true) {
    for (const relativePath of [".mcp.json", join(".github", "mcp.json")]) {
      const path = join(directory, relativePath);
      let content;
      try {
        content = await readStableRegularFile(
          path,
          MAX_PROVIDER_STATE_BYTES,
          "Copilot MCP configuration",
        );
      } catch (error) {
        throw new Error(
          `Copilot MCP isolation could not inspect ${path}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (content === undefined) continue;
      filesVisited += 1;
      if (filesVisited > MAX_COPILOT_WORKSPACE_MCP_FILES) {
        throw new Error(
          "Copilot MCP isolation exceeded the bounded workspace configuration-file count.",
        );
      }
      const text = decodeStrictUtf8(
        content,
        `Copilot MCP configuration at ${path}`,
      );
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new Error(
          `Copilot MCP configuration is malformed JSON at ${path}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        throw new Error(
          `Copilot MCP configuration at ${path} must be a JSON object so provider-native servers can be isolated.`,
        );
      }
      const parsedRecord = parsed as Record<string, unknown>;
      const rawMcpServers = parsedRecord.mcpServers;
      if (
        rawMcpServers !== undefined &&
        (typeof rawMcpServers !== "object" ||
          rawMcpServers === null ||
          Array.isArray(rawMcpServers))
      ) {
        throw new Error(
          `Copilot MCP configuration at ${path} has an invalid mcpServers value; expected a JSON object.`,
        );
      }
      const mcpServers =
        rawMcpServers === undefined
          ? parsedRecord
          : (rawMcpServers as Record<string, unknown>);
      for (const name of Object.keys(mcpServers)) {
        if (projectedNames.has(name)) {
          throw new Error(
            `Copilot MCP isolation found provider-native server ${JSON.stringify(name)} at ${path}, which conflicts with Machdoch's projected server name. Rename or remove the provider-native entry.`,
          );
        }
        if (
          name.length === 0 ||
          hasInvalidCopilotMcpServerNameCharacter(name) ||
          Buffer.from(name, "utf8").toString("utf8") !== name
        ) {
          throw new Error(
            `Copilot MCP server name ${JSON.stringify(name)} is outside Copilot CLI's documented printable-name contract and cannot be disabled safely.`,
          );
        }
        if (!names.has(name)) {
          disableArgumentBytes += Buffer.byteLength(
            `--disable-mcp-server=${name}`,
            "utf8",
          );
          if (disableArgumentBytes > MAX_COPILOT_DISABLE_MCP_ARGUMENT_BYTES) {
            throw new Error(
              `Copilot MCP isolation exceeds the ${MAX_COPILOT_DISABLE_MCP_ARGUMENT_BYTES}-byte portable command-argument bound.`,
            );
          }
          names.add(name);
        }
        if (names.size > MAX_COPILOT_WORKSPACE_MCP_SERVERS) {
          throw new Error(
            "Copilot MCP isolation exceeded the bounded workspace server count.",
          );
        }
      }
    }
    if (directory === gitRoot || gitRoot === undefined) {
      break;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      break;
    }
    directory = parent;
  }

  return [...names].sort(compareCanonicalStrings);
};

const getMcpServers = (projection: McpProjection): Record<string, unknown> => {
  const value = projection.config.mcpServers;
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
};

const renderCodexUntrustedProjectsToml = (workspaceRoot: string): string => {
  const paths: string[] = [];
  let path = resolve(workspaceRoot);

  while (true) {
    paths.push(path);
    const parent = dirname(path);
    if (parent === path) break;
    path = parent;
  }

  return paths
    .map(
      (projectPath) =>
        `[projects.${quoteTomlKey(projectPath)}]\ntrust_level = "untrusted"`,
    )
    .join("\n\n");
};

const renderCodexEnrollment = async (
  rootPath: string,
  systemInstructions: string,
  projection: McpProjection,
  workspaceRoot: string,
): Promise<RenderedEnrollmentFiles> => {
  const codexHome = join(rootPath, "codex-home");
  await mkdir(codexHome, { recursive: true, mode: 0o700 });
  await linkCodexAuthentication(codexHome);
  const configPath = join(codexHome, "config.toml");
  const content = [
    `developer_instructions = ${JSON.stringify(systemInstructions)}`,
    'cli_auth_credentials_store = "file"',
    "project_doc_max_bytes = 0",
    "project_doc_fallback_filenames = []",
    "mcp_optional_startup_grace_ms = 0",
    renderCodexUntrustedProjectsToml(workspaceRoot),
    renderCodexMcpToml(getMcpServers(projection)),
  ]
    .filter((entry) => entry.trim().length > 0)
    .join("\n\n")
    .concat("\n");
  return {
    args: [
      "--config",
      "project_doc_max_bytes=0",
      "--config",
      "project_doc_fallback_filenames=[]",
    ],
    env: { CODEX_HOME: codexHome },
    route: "codex-developer-config",
    files: [
      {
        path: configPath,
        digest: await writePrivateFile(configPath, content),
        role: "instruction-and-mcp-configuration",
        purpose:
          "Run-scoped Codex developer instructions and MCP configuration",
      },
    ],
  };
};

const renderClaudeEnrollment = async (
  rootPath: string,
  systemInstructions: string,
  projection: McpProjection,
  features: ReadonlySet<string>,
): Promise<RenderedEnrollmentFiles> => {
  const claudeHome = join(rootPath, "claude-home");
  await mkdir(claudeHome, { recursive: true, mode: 0o700 });
  const instructionPath = join(rootPath, "system-prompt.md");
  const mcpPath = join(rootPath, "mcp.json");
  const instructionDigest = await writePrivateFile(
    instructionPath,
    systemInstructions,
  );
  await writeJsonAtomically(mcpPath, projection.config);
  await chmod(mcpPath, 0o600).catch(() => undefined);
  const args = [
    ...(canUseClaudeBareMode(features) ? ["--bare"] : []),
    "--setting-sources",
    "",
    "--append-system-prompt-file",
    instructionPath,
    ...(features.has("--append-subagent-system-prompt-file")
      ? ["--append-subagent-system-prompt-file", instructionPath]
      : []),
    "--mcp-config",
    mcpPath,
    "--strict-mcp-config",
  ];
  return {
    args,
    env: {
      CLAUDE_CONFIG_DIR: claudeHome,
      CLAUDE_SECURESTORAGE_CONFIG_DIR:
        process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR ??
        process.env.CLAUDE_CONFIG_DIR?.trim() ??
        "",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      ...(projection.startupTimeoutMs > 0
        ? { MCP_TIMEOUT: String(projection.startupTimeoutMs) }
        : {}),
    },
    route: "claude-system-prompt-file",
    files: [
      {
        path: instructionPath,
        digest: instructionDigest,
        role: "instruction-transport",
        purpose: "Run-scoped Claude appended system prompt",
      },
      {
        path: mcpPath,
        digest: sha256(`${JSON.stringify(projection.config, null, 2)}\n`),
        role: "mcp-configuration",
        purpose: "Run-scoped Claude MCP configuration",
      },
    ],
  };
};

const renderCopilotEnrollment = async (
  rootPath: string,
  systemInstructions: string,
  projection: McpProjection,
  workspaceRoot: string,
): Promise<RenderedEnrollmentFiles> => {
  const copilotHome = join(rootPath, "copilot-home");
  const copilotCacheHome = join(rootPath, "copilot-cache");
  await Promise.all([
    mkdir(copilotHome, { recursive: true, mode: 0o700 }),
    mkdir(copilotCacheHome, { recursive: true, mode: 0o700 }),
  ]);
  await copyCopilotAuthentication(copilotHome);
  const agentId = `machdoch-${sha256(rootPath).slice(0, 24)}`;
  const agentsPath = join(copilotHome, "agents");
  await mkdir(agentsPath, { recursive: true, mode: 0o700 });
  const agentPath = join(agentsPath, `${agentId}.agent.md`);
  const agentContent = [
    "---",
    `name: ${agentId}`,
    "description: Invocation-scoped Machdoch instruction adapter",
    "infer: false",
    "---",
    systemInstructions,
    "",
  ].join("\n");
  const agentDigest = await writePrivateFile(agentPath, agentContent);
  const mcpPath = join(rootPath, "mcp.json");
  await writeJsonAtomically(mcpPath, projection.config);
  await chmod(mcpPath, 0o600).catch(() => undefined);
  const projectedNames = new Set(projection.servers.map((server) => server.id));
  const disabledWorkspaceServers = await readCopilotWorkspaceMcpNames(
    workspaceRoot,
    projectedNames,
  );
  return {
    args: [
      "--no-auto-update",
      "--no-custom-instructions",
      `--agent=${agentId}`,
      `--additional-mcp-config=@${mcpPath}`,
      "--disable-builtin-mcps",
      ...disabledWorkspaceServers.map((name) => `--disable-mcp-server=${name}`),
    ],
    env: {
      COPILOT_HOME: copilotHome,
      COPILOT_CACHE_HOME: copilotCacheHome,
      COPILOT_PLUGIN_DIR_ONLY: "true",
    },
    route: "copilot-custom-agent",
    files: [
      {
        path: agentPath,
        digest: agentDigest,
        role: "instruction-transport",
        purpose: "Run-scoped Copilot custom-agent instructions",
      },
      {
        path: mcpPath,
        digest: sha256(`${JSON.stringify(projection.config, null, 2)}\n`),
        role: "mcp-configuration",
        purpose: "Run-scoped Copilot MCP configuration",
      },
    ],
  };
};

/**
 * Provider homes live only as long as one run. Linking the folder where the CLI
 * keeps its transcripts to a lasting store lets a later run, or the run after a
 * crash, continue the conversation. Removing the home removes just the link.
 */
const linkProviderSessionStore = async (
  provider: AgentCliProvider,
  env: NodeJS.ProcessEnv,
  store: string,
): Promise<void> => {
  const [home, transcripts] =
    provider === "claude-cli"
      ? [env.CLAUDE_CONFIG_DIR, "projects"]
      : provider === "codex-cli"
        ? [env.CODEX_HOME, "sessions"]
        : [env.COPILOT_HOME, "session-state"];
  if (!home) throw new Error("The provider home is missing from enrollment.");
  await symlink(
    store,
    join(home, transcripts),
    process.platform === "win32" ? "junction" : "dir",
  );
};

const renderEnrollment = async (
  provider: AgentCliProvider,
  rootPath: string,
  systemInstructions: string,
  projection: McpProjection,
  workspaceRoot: string,
  features: ReadonlySet<string>,
): Promise<RenderedEnrollmentFiles> => {
  switch (provider) {
    case "codex-cli":
      return renderCodexEnrollment(
        rootPath,
        systemInstructions,
        projection,
        workspaceRoot,
      );
    case "claude-cli":
      return renderClaudeEnrollment(
        rootPath,
        systemInstructions,
        projection,
        features,
      );
    case "copilot-cli":
      return renderCopilotEnrollment(
        rootPath,
        systemInstructions,
        projection,
        workspaceRoot,
      );
  }
};

const createMcpCoverage = (
  params: MaterializeCliEnrollmentParams,
  projection: McpProjection,
): EnrollmentCoverageEntry[] => {
  return [
    ...projection.servers.map(
      (server): EnrollmentCoverageEntry => ({
        entityId: `mcp-server:${server.canonicalId}`,
        entityKind: "mcp-server",
        provider: params.provider,
        digest: server.digest,
        route: server.route,
        fidelity: "exact",
        refreshState: "filesystem-current",
        covered: true,
        capabilities: server.capabilities,
        evidence: [
          {
            kind: "file-hash",
            detail: "Run-scoped provider MCP configuration",
            digest: server.digest,
          },
        ],
        ...(server.warnings.length === 0
          ? {}
          : { warning: server.warnings.join(" ") }),
      }),
    ),
    ...projection.uncoveredServers.map(
      (server): EnrollmentCoverageEntry => ({
        entityId: `mcp-server:${server.canonicalId}`,
        entityKind: "mcp-server",
        provider: params.provider,
        digest: server.digest,
        route: "uncovered",
        fidelity: "degraded",
        refreshState: "degraded",
        covered: false,
        capabilities: server.capabilities,
        evidence: [],
        warning: server.reason,
      }),
    ),
  ];
};

const createMaterializedInstructionDelivery = (
  params: MaterializeCliEnrollmentParams,
  deliveryPlan: InstructionDeliveryPlan,
  transportRoute: RenderedEnrollmentFiles["route"],
  instructionPayloadBytes: number,
  instructionPayloadIncludedInRequest: boolean,
): MaterializedInstructionDelivery => ({
  resolutionId: params.resolution.resolutionId,
  planId: deliveryPlan.planId,
  canonicalDigest: params.resolution.canonicalDigest,
  environmentDigest: params.resolution.environmentDigest,
  grade: deliveryPlan.grade,
  planRoute: deliveryPlan.route,
  transportRoute,
  envelopeBytes: params.resolution.budget.envelopeBytes,
  instructionPayloadBytes,
  instructionPayloadIncludedInRequest,
  ...((params.resolution.budget.estimatedTotalInstructionTokens ??
    params.resolution.budget.estimatedTokens) === undefined
    ? {}
    : {
        estimatedTokens:
          params.resolution.budget.estimatedTotalInstructionTokens ??
          params.resolution.budget.estimatedTokens,
      }),
  truncation: "none",
  sources: params.resolution.selectedSources.map((source) => ({
    id: source.id,
    name: source.name,
    kind: source.kind,
    scopePath: source.scopePath,
    precedence: source.precedence,
    digest: source.digest,
    byteLength: source.byteLength,
    lineCount: source.lineCount,
  })),
  dimensions: deliveryPlan.dimensions.map((dimension) => ({
    ...dimension,
  })),
});

const redactArgumentValues = (args: readonly string[]): string[] =>
  args.map((arg) =>
    arg.startsWith("--") ? (arg.split("=")[0] ?? arg) : "<value>",
  );

const describeBlockedCliDelivery = (plan: InstructionDeliveryPlan): string =>
  (plan.capability.mechanism === UNAVAILABLE_CLI_MECHANISM
    ? plan.capability.evidence.at(-1)
    : undefined) ??
  `The selected CLI cannot satisfy the native instruction contract: ${plan.blockingReasons.join(" ") || "the delivery plan is unsupported."}`;

const describeProbeChange = (
  before: InstructionDeliveryPlan,
  after: InstructionDeliveryPlan,
): string =>
  before.capability.version !== after.capability.version
    ? `The CLI changed from ${before.capability.version ?? "an unknown version"} to ${after.capability.version ?? "an unknown version"} while this run started. `
    : "The CLI reports different features than when this run started. ";

/**
 * Checks the CLI again right before launch. It can update itself between the
 * first check and now, so a plan that a fresh probe confirms is fine while it
 * passes every check.
 */
const probeCliDeliveryPlan = async (
  params: MaterializeCliEnrollmentParams,
): Promise<{
  probe: ProviderProbeResult;
  plan: InstructionDeliveryPlan;
}> => {
  for (let attempt = 1; ; attempt += 1) {
    const probe = await probeProviderCli(params.provider, params.executable, {
      force: attempt > 1,
    });
    const capability = createCliInstructionCapabilityFromProbe(
      params.resolution,
      probe,
    );
    const plan = createInstructionDeliveryPlan(params.resolution, {
      capability,
    });
    const deliverable =
      plan.grade !== "unsupported" && plan.blockingReasons.length === 0;
    const confirmed =
      attempt > 1 || plan.planId === params.deliveryPlan.planId;
    if (
      deliverable &&
      confirmed &&
      (!params.nativeSubagents ||
        supportsNativeSubagentInstructionDelivery(plan.capability))
    ) {
      return { probe, plan };
    }
    if (attempt < PROVIDER_CAPABILITY_PROBE_ATTEMPTS) continue;
    if (deliverable) assertNativeSubagentInstructionDelivery(plan);
    throw new Error(
      `${describeProbeChange(params.deliveryPlan, plan)}${describeBlockedCliDelivery(plan)}`,
    );
  }
};

export const materializeCliEnrollment = async (
  params: MaterializeCliEnrollmentParams,
): Promise<MaterializedCliEnrollment> => {
  if (
    params.resolution.providerId !== params.provider ||
    params.resolution.surface !== "cli" ||
    params.deliveryPlan.resolutionId !== params.resolution.resolutionId ||
    params.deliveryPlan.providerId !== params.resolution.providerId ||
    params.deliveryPlan.surface !== params.resolution.surface ||
    params.deliveryPlan.canonicalDigest !== params.resolution.canonicalDigest ||
    params.deliveryPlan.environmentDigest !==
      params.resolution.environmentDigest ||
    params.runtimeSystemInstructions.trim().length === 0
  ) {
    throw new Error(
      "CLI materialization requires matching frozen instructions, a delivery plan, and non-empty run-scoped system instructions.",
    );
  }
  if (
    params.deliveryPlan.grade === "unsupported" ||
    params.deliveryPlan.blockingReasons.length > 0
  ) {
    throw new Error(describeBlockedCliDelivery(params.deliveryPlan));
  }
  const directory = getEnrollmentDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await cleanupBeforeEnrollment(directory);
  const rootPath = await mkdtemp(join(directory, SESSION_ROOT_PREFIX));
  await chmod(rootPath, 0o700).catch(() => undefined);
  await writeSessionMarker({
    schemaVersion: SESSION_MARKER_SCHEMA_VERSION,
    kind: "machdoch-instruction-run",
    runId: params.runId,
    rootPath,
    ownerProcessId: process.pid,
    createdAt: new Date().toISOString(),
    state: "active",
  });

  try {
    const [{ probe, plan: deliveryPlan }, projection] = await Promise.all([
      probeCliDeliveryPlan(params),
      projectMcpForProvider(params.provider, params.workspaceRoot, {
        appRun: { id: params.runId, readOnly: params.appReadOnly !== false },
        machdochCliLaunch: params.machdochCliLaunch,
        ...(params.localMcp ? { localMcp: params.localMcp } : {}),
        ...(params.localMcpOnly ? { localMcpOnly: true } : {}),
        ...(params.skipUnreachableMcpServers
          ? { skipUnreachableMcpServers: true }
          : {}),
      }),
    ]);
    const mcpInitializationInstructions = params.localMcpOnly
      ? []
      : params.resolution.mcpInitializationInstructions;
    const projectedMcpServerIds = new Set(
      projection.servers.map((server) => server.canonicalId),
    );
    const instructionPayload = renderInstructionTransportPayload(
      params.resolution.renderedEnvelope,
      params.skipUnreachableMcpServers
        ? mcpInitializationInstructions.filter((snapshot) =>
            snapshot.serverIds.every((serverId) =>
              projectedMcpServerIds.has(serverId),
            ),
          )
        : mcpInitializationInstructions,
    );
    const systemInstructions = [
      params.runtimeSystemInstructions.trim(),
      instructionPayload,
    ].join("\n\n");
    const providerFeatures = new Set(probe.features);
    const rendered = await renderEnrollment(
      params.provider,
      rootPath,
      systemInstructions,
      projection,
      params.workspaceRoot,
      providerFeatures,
    );
    if (params.providerSessionStore) {
      await linkProviderSessionStore(
        params.provider,
        rendered.env,
        params.providerSessionStore,
      );
    }
    const skillHome = params.provider === "codex-cli" ? rendered.env.CODEX_HOME : params.provider === "copilot-cli" ? rendered.env.COPILOT_HOME : undefined;
    if (skillHome) {
      const skills = await materializeManagedSkills(join(skillHome, "skills"));
      rendered.files.push(...skills.map((file) => ({ ...file, role: "skill-resource" as const, purpose: "Run-scoped managed skill" })));
    }
    const enrollmentEnvironment: NodeJS.ProcessEnv = {
      ...projection.environment,
      ...rendered.env,
    };
    const instructionDelivery = createMaterializedInstructionDelivery(
      params,
      deliveryPlan,
      rendered.route,
      Buffer.byteLength(instructionPayload, "utf8"),
      true,
    );
    const sortedProviderFeatures = [...probe.features].sort(
      compareCanonicalStrings,
    );
    const providerProbeDigest = sha256(
      JSON.stringify({
        provider: probe.provider,
        executable: probe.executable,
        version: probe.version ?? null,
        features: sortedProviderFeatures,
      }),
    );
    const coverage = createMcpCoverage(params, projection);
    const coverageSummary = summarizeEnrollmentCoverage(coverage);
    const manifestPath = join(rootPath, "enrollment-manifest.json");
    const manifest: EnrollmentManifest = {
      schemaVersion: PROVIDER_ENROLLMENT_MANIFEST_SCHEMA_VERSION,
      runId: params.runId,
      provider: params.provider,
      ...(probe.version === undefined
        ? {}
        : { providerVersion: probe.version }),
      providerFeatures: sortedProviderFeatures,
      providerProbeDigest,
      workspaceId:
        params.resolution.workspaceId ??
        `unconfigured:${sha256(params.workspaceRoot).slice(0, 20)}`,
      createdAt: new Date().toISOString(),
      instructionDelivery,
      mcp: {
        effectiveConfigDigest: projection.effectiveConfigDigest,
        catalogDigest: projection.catalogDigest,
        servers: projection.servers.map((server) => ({
          id: server.id,
          canonicalId: server.canonicalId,
          digest: server.digest,
          route: server.route,
          capabilities: server.capabilities,
        })),
      },
      renderedFiles: rendered.files,
      nativeSources: params.resolution.nativeInventory.map((record) => ({
        path: record.path,
        location: record.location,
        convention: record.convention,
        status: record.status,
        ...(record.digest === undefined ? {} : { digest: record.digest }),
      })),
      arguments: redactArgumentValues(rendered.args),
      environmentKeys: Object.keys(enrollmentEnvironment).sort(),
      coverage,
      coverageSummary,
      warnings: [
        ...params.resolution.budget.advisories,
        ...projection.warnings,
        ...probe.warnings,
        ...deliveryPlan.dimensions
          .filter((entry) => entry.status !== "satisfied")
          .map((entry) => `${entry.name}: ${entry.detail}`),
      ],
    };
    await writeJsonAtomically(manifestPath, manifest);
    await chmod(manifestPath, 0o600).catch(() => undefined);

    return {
      provider: params.provider,
      rootPath,
      deliveryPlan,
      instructionDelivery,
      instructionRoute: rendered.route,
      mcpProjection: projection,
      args: rendered.args,
      env: enrollmentEnvironment,
      manifest,
      manifestPath,
      dispose: async (): Promise<EnrollmentDisposalResult> =>
        removeSessionRoot(rootPath, directory),
    };
  } catch (error) {
    try {
      const cleanupResult = await removeSessionRoot(rootPath, directory);
      if (cleanupResult.status === "deferred") {
        throw new Error(
          `Temporary enrollment cleanup was deferred after ${cleanupResult.errorCode ?? "an unknown filesystem error"}.`,
        );
      }
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `CLI enrollment failed and Machdoch could not remove its temporary state at ${rootPath}.`,
      );
    }
    throw error;
  }
};
