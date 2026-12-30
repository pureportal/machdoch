import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { runStreamingCommand } from "../_helpers/streaming-command.js";
import { encodeContentLengthFrame } from "../_helpers/copilot-server-session.js";
import type {
  AgentCliProvider,
  ConfiguredModelProvider,
} from "../runtime-contract.generated.js";
import type {
  ProviderCapabilityProfile,
  ProviderProbeResult,
} from "./types.js";
import { compareCanonicalStrings, sha256 } from "@machdoch/model-runtime/digests";

export const PROVIDER_CAPABILITY_REGISTRY = {
  openai: {
    provider: "openai",
    instructionAuthority: "developer",
    instructionMechanism: "Responses API instructions",
    mcpMechanism: "application-managed",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: false,
    refreshBoundary: "request",
  },
  anthropic: {
    provider: "anthropic",
    instructionAuthority: "system",
    instructionMechanism: "Messages API system",
    mcpMechanism: "application-managed",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: false,
    refreshBoundary: "request",
  },
  google: {
    provider: "google",
    instructionAuthority: "system",
    instructionMechanism: "Gemini systemInstruction",
    mcpMechanism: "application-managed",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: false,
    refreshBoundary: "request",
  },
  langdock: {
    provider: "langdock",
    instructionAuthority: "system",
    instructionMechanism: "first system message",
    mcpMechanism: "application-managed",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: false,
    refreshBoundary: "request",
  },
  local: {
    provider: "local",
    instructionAuthority: "system",
    instructionMechanism: "first system message",
    mcpMechanism: "application-managed",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: false,
    refreshBoundary: "request",
  },
  "codex-cli": {
    provider: "codex-cli",
    instructionAuthority: "developer",
    instructionMechanism: "isolated config.toml developer_instructions",
    mcpMechanism: "native-config",
    supportedMcpTransports: ["stdio", "streamable-http"],
    supportsPerServerProxy: true,
    refreshBoundary: "invocation",
  },
  "claude-cli": {
    provider: "claude-cli",
    instructionAuthority: "system",
    instructionMechanism: "--append-system-prompt-file",
    mcpMechanism: "native-config",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: true,
    refreshBoundary: "invocation",
  },
  "copilot-cli": {
    provider: "copilot-cli",
    instructionAuthority: "native-file",
    instructionMechanism: "run-scoped custom agent selected with --agent",
    mcpMechanism: "native-config",
    supportedMcpTransports: ["stdio", "streamable-http", "sse"],
    supportsPerServerProxy: true,
    refreshBoundary: "invocation",
  },
} as const satisfies Record<ConfiguredModelProvider, ProviderCapabilityProfile>;

const PROVIDER_PROBE_CACHE_TTL_MS = 30 * 60 * 1_000;
const PROVIDER_PROBE_TIMEOUT_MS = 12_000;
const PROVIDER_PROBE_RETRY_TIMEOUT_MS = 30_000;
const MAX_CACHED_PROBES = 64;
let activeProbeCommands = 0;
const waitingProbeCommands: Array<() => void> = [];
const probeCache = new Map<
  string,
  { expiresAt: number; pending: boolean; result: Promise<ProviderProbeResult> }
>();

const shouldUseShell = (executable: string): boolean => {
  return (
    process.platform === "win32" &&
    [".cmd", ".bat"].includes(extname(executable).toLowerCase())
  );
};

interface ServerHandshake {
  input: string;
  isAnswered: (stdout: string) => boolean;
}

const captureCommand = async (
  executable: string,
  args: string[],
  timeoutMs = PROVIDER_PROBE_TIMEOUT_MS,
  handshake?: ServerHandshake,
): Promise<{
  output: string;
  exitCode: number | null;
  answered?: boolean;
  failureReason?: string;
}> => {
  const shell = shouldUseShell(executable);
  if (
    shell &&
    (/["\r\n&|<>^%!]/u.test(executable) ||
      args.some((arg) => !/^[A-Za-z0-9-]+$/u.test(arg)))
  ) {
    throw new Error(
      "The provider command wrapper or probe arguments contain shell metacharacters.",
    );
  }
  await new Promise<void>((resolve) => {
    if (activeProbeCommands < 2) {
      activeProbeCommands += 1;
      resolve();
    } else waitingProbeCommands.push(resolve);
  });
  const handshakeStop = new AbortController();
  let handshakeOutput = "";
  let answered = false;
  try {
    // Probe arguments are fixed flag/subcommand tokens, checked above. Supply
    // a complete command for .cmd/.bat wrappers; Node's shell+args API is deprecated.
    const result = await runStreamingCommand(
      shell ? `"${executable}" ${args.join(" ")}` : executable,
      shell ? [] : args,
      {
        cwd: process.cwd(),
        env: process.env,
        shell,
        timeoutMs,
        maxBufferBytes: 128_000,
        ...(handshake
          ? {
              input: handshake.input,
              signal: handshakeStop.signal,
              onOutput: ({ stream, chunk }) => {
                if (stream !== "stdout" || answered) return;
                handshakeOutput += chunk;
                if (!handshake.isAnswered(handshakeOutput)) return;
                answered = true;
                handshakeStop.abort();
              },
            }
          : {}),
      },
    );
    return {
      output: `${result.stdout}\n${result.stderr}`.trim().slice(-64_000),
      exitCode: result.exitCode,
      ...(answered ? { answered } : {}),
    };
  } catch (error) {
    if (answered) {
      return { output: handshakeOutput.trim().slice(-64_000), exitCode: null, answered };
    }
    const failure = error as {
      stdout?: string;
      stderr?: string;
      code?: unknown;
    };
    return {
      output: `${failure.stdout ?? ""}\n${failure.stderr ?? ""}`
        .trim()
        .slice(-64_000),
      exitCode: typeof failure.code === "number" ? failure.code : null,
      failureReason: [
        (error instanceof Error ? error.message : String(error)).slice(
          0,
          1_000,
        ),
        failure.stderr?.trim().slice(-1_000),
      ]
        .filter(Boolean)
        .join("\n"),
    };
  } finally {
    const next = waitingProbeCommands.shift();
    if (next) next();
    else activeProbeCommands -= 1;
  }
};

const detectFeatures = (provider: AgentCliProvider, help: string): string[] => {
  const candidates =
    provider === "codex-cli"
      ? ["--config", "--json", "developer_instructions", "mcp_servers", "app-server"]
      : provider === "claude-cli"
        ? [
            "--append-system-prompt-file",
            "--append-subagent-system-prompt-file",
            "--autocompact",
            "--effort",
            "--fallback-model",
            "--input-format",
            "--json-schema",
            "--max-budget-usd",
            "--mcp-config",
            "--output-format",
            "--strict-mcp-config",
            "--bare",
            "--setting-sources",
            "--verbose",
            "--session-id",
            "--system-prompt-snapshot",
          ]
        : [
            "--agent",
            "--attachment",
            "--context",
            "--reasoning-effort",
            "--no-auto-update",
            "--no-custom-instructions",
            "--output-format",
            "--stream",
            "--additional-mcp-config",
            "--disable-builtin-mcps",
            "--disable-mcp-server",
          ];

  return candidates.filter((feature) => {
    const escaped = feature.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return new RegExp(
      `(?:^|[^A-Za-z0-9_-])${escaped}(?=$|[^A-Za-z0-9_-])`,
      "mu",
    ).test(help);
  });
};

// Claude Code accepts these flags but no longer lists them in `--help`.
const CLAUDE_UNLISTED_FILE_FLAGS = [
  "--append-system-prompt-file",
  "--append-subagent-system-prompt-file",
] as const;
const CLAUDE_FLAG_PROBE_MISSING_FILE = "machdoch-flag-probe-missing-file";

const detectUnlistedClaudeFileFlags = async (
  executable: string,
  advertised: readonly string[],
): Promise<{ accepted: string[]; completed: boolean }> => {
  const accepted: string[] = [];
  let completed = true;
  for (const flag of CLAUDE_UNLISTED_FILE_FLAGS) {
    if (advertised.includes(flag)) continue;
    // A known flag fails on the missing file before any model request; an
    // unknown flag fails earlier with "unknown option". A check that never
    // finished proves neither, and the launch itself rejects an unknown flag.
    const result = await captureCommand(executable, [
      "-p",
      flag,
      CLAUDE_FLAG_PROBE_MISSING_FILE,
    ]);
    completed &&= result.exitCode !== null;
    if (result.exitCode !== 0 && !/unknown option/iu.test(result.output))
      accepted.push(flag);
  }
  return { accepted, completed };
};

// Codex features Machdoch switches on per run; `codex features list` shows
// whether this build still has them.
const CODEX_PROBED_FEATURES = ["goals", "multi_agent"] as const;

// Copilot's SDK mode is not listed in `--help`. A supporting build answers the
// JSON-RPC `connect` request and keeps serving; older builds reject the flag.
const COPILOT_HEADLESS_HANDSHAKE: ServerHandshake = {
  input: encodeContentLengthFrame({ jsonrpc: "2.0", id: 1, method: "connect", params: {} }),
  isAnswered: (stdout) => /"id"\s*:\s*1\s*[,}]/u.test(stdout) && /"jsonrpc"\s*:\s*"2\.0"/u.test(stdout),
};

const detectCopilotHeadlessMode = async (
  executable: string,
  advertised: readonly string[],
): Promise<string[]> => {
  const result = await captureCommand(
    executable,
    [
      "--headless",
      "--stdio",
      ...(advertised.includes("--no-auto-update") ? ["--no-auto-update"] : []),
    ],
    PROVIDER_PROBE_TIMEOUT_MS,
    COPILOT_HEADLESS_HANDSHAKE,
  );
  return result.answered || result.exitCode === 0 ? ["--headless"] : [];
};

const detectCodexFeatures = async (executable: string): Promise<string[]> => {
  const result = await captureCommand(executable, ["features", "list"]);
  if (result.exitCode !== 0) return [];
  return CODEX_PROBED_FEATURES.filter((feature) =>
    new RegExp(`^${feature}\\s+(?!removed\\b)\\S`, "mu").test(result.output),
  );
};

export const probeProviderCli = async (
  provider: AgentCliProvider,
  executable: string,
  options: { force?: boolean } = {},
): Promise<ProviderProbeResult> => {
  const metadata = await stat(executable).catch(() => undefined);
  const key = JSON.stringify([
    provider,
    executable,
    process.cwd(),
    process.env.PATH ?? process.env.Path,
    metadata && [metadata.dev, metadata.ino, metadata.size, metadata.mtimeMs],
  ]);
  const cached = probeCache.get(key);
  if (
    cached &&
    (cached.pending ||
      (options.force !== true && cached.expiresAt > Date.now()))
  ) {
    probeCache.delete(key);
    probeCache.set(key, cached);
    return structuredClone(await cached.result);
  }
  probeCache.delete(key);

  let probeCompleted = false;
  const pending = (async (): Promise<ProviderProbeResult> => {
    const warnings: string[] = [];
    let versionResult = await captureCommand(executable, ["--version"]);
    if (versionResult.exitCode !== 0) {
      versionResult = await captureCommand(
        executable,
        ["--version"],
        PROVIDER_PROBE_RETRY_TIMEOUT_MS,
      );
      warnings.push(
        "Provider version probe did not complete successfully on the first attempt and was retried.",
      );
    }

    if (versionResult.failureReason) {
      warnings.push(
        `Provider version probe failed: ${versionResult.failureReason}`,
      );
    }
    let helpResult = await captureCommand(executable, ["--help"]);

    if (helpResult.exitCode !== 0) {
      helpResult = await captureCommand(
        executable,
        ["--help"],
        PROVIDER_PROBE_RETRY_TIMEOUT_MS,
      );
      warnings.push(
        "Provider help probe did not complete successfully on the first attempt and was retried.",
      );
    }

    if (helpResult.failureReason) {
      warnings.push(`Provider help probe failed: ${helpResult.failureReason}`);
    }
    if (provider === "codex-cli") {
      let execHelpResult = await captureCommand(executable, ["exec", "--help"]);
      if (execHelpResult.exitCode !== 0) {
        execHelpResult = await captureCommand(
          executable,
          ["exec", "--help"],
          PROVIDER_PROBE_RETRY_TIMEOUT_MS,
        );
        warnings.push(
          "Codex exec help probe did not complete successfully on the first attempt and was retried.",
        );
      }
      if (execHelpResult.failureReason) {
        warnings.push(
          `Codex exec help probe failed: ${execHelpResult.failureReason}`,
        );
      }
      helpResult = {
        output: `${helpResult.output}\n${execHelpResult.output}`.trim(),
        exitCode:
          helpResult.exitCode === null || execHelpResult.exitCode === null
            ? null
            : helpResult.exitCode !== 0
              ? helpResult.exitCode
              : execHelpResult.exitCode,
      };
    }

    if (helpResult.exitCode === null) {
      warnings.push(
        "Provider help probe did not complete; required run-scoped instruction flags could not be confirmed.",
      );
    } else if (helpResult.exitCode !== 0) {
      warnings.push(
        "Provider help probe returned a non-zero exit code; required run-scoped instruction flags could not be confirmed.",
      );
    }

    const advertisedFeatures =
      helpResult.exitCode === 0
        ? detectFeatures(provider, helpResult.output)
        : [];
    const claudeFileFlags =
      provider === "claude-cli" && helpResult.exitCode === 0
        ? await detectUnlistedClaudeFileFlags(executable, advertisedFeatures)
        : undefined;
    if (claudeFileFlags?.completed === false) {
      warnings.push(
        "Claude instruction file flag probe did not complete; the launch will reject the flag if this CLI does not support it.",
      );
    }
    probeCompleted =
      versionResult.exitCode === 0 &&
      helpResult.exitCode === 0 &&
      claudeFileFlags?.completed !== false;
    const features =
      helpResult.exitCode !== 0
        ? advertisedFeatures
        : claudeFileFlags
          ? [...advertisedFeatures, ...claudeFileFlags.accepted]
          : provider === "codex-cli"
            ? [...advertisedFeatures, ...(await detectCodexFeatures(executable))]
            : [
                ...advertisedFeatures,
                ...(await detectCopilotHeadlessMode(
                  executable,
                  advertisedFeatures,
                )),
              ];
    const version =
      versionResult.exitCode === 0
        ? versionResult.output
            .split(/\r?\n/u)
            .find((line) => /\b\d+\.\d+\.\d+\b/u.test(line))
            ?.trim()
        : undefined;
    const failureReason = versionResult.failureReason ?? helpResult.failureReason;
    return {
      provider,
      executable,
      available: versionResult.exitCode === 0 || helpResult.exitCode === 0,
      ...(version ? { version } : {}),
      features,
      warnings,
      ...(failureReason ? { failureReason } : {}),
    };
  })();

  probeCache.set(key, {
    expiresAt: Infinity,
    pending: true,
    result: pending,
  });
  void pending.then(
    () => {
      const cached = probeCache.get(key);
      if (cached?.result === pending) {
        if (probeCompleted) {
          cached.pending = false;
          cached.expiresAt = Date.now() + PROVIDER_PROBE_CACHE_TTL_MS;
        } else {
          probeCache.delete(key);
        }
      }
      for (const [cachedKey, entry] of probeCache) {
        if (
          !entry.pending &&
          (entry.expiresAt <= Date.now() || probeCache.size > MAX_CACHED_PROBES)
        )
          probeCache.delete(cachedKey);
      }
    },
    () => {
      if (probeCache.get(key)?.result === pending) {
        probeCache.delete(key);
      }
    },
  );
  return structuredClone(await pending);
};

export const createProviderProbeEvidence = (
  probe: ProviderProbeResult,
): string =>
  `cli-probe:${sha256(
    JSON.stringify({
      provider: probe.provider,
      executable: probe.executable,
      available: probe.available,
      version: probe.version ?? null,
      features: [...probe.features].sort(compareCanonicalStrings),
    }),
  )}`;
