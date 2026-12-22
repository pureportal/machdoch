import process from "node:process";
import { getHelpText, parseCliArgs } from "./_helpers/cli-args.js";
import type {
  CommandName,
  ParsedCliArgs,
  SchedulerCliAction,
} from "./_helpers/cli-args.js";
import { writeStderrLine, writeStdoutLine } from "./_helpers/cli-io.js";
import { createCliStyle } from "./_helpers/cli-terminal.js";
import { readTaskFromStdin } from "./_helpers/cli-task-stdin.js";
import { trackCliCommand } from "./_helpers/cli-analytics.js";
import { resolveCliWorkspaceRoot } from "./_helpers/cli-workspace.js";

const AGENT_RUNTIME_COMMANDS = new Set<CommandName>([
  "live-voice",
  "mcp-apps",
  "run",
  "chat",
  "interview",
  "ralph",
  "scheduler",
  "fleet",
]);

const SCHEDULER_EXECUTOR_ACTIONS = new Set<SchedulerCliAction>([
  "run-due",
  "run-all-due",
  "trigger",
  "retry",
  "service",
  "service-all",
]);

const AGENT_RUNTIME_SHUTDOWN_GRACE_MS = 5_000;

const usesAgentRuntime = (args: ParsedCliArgs): boolean => {
  if (args.command === "ralph") {
    if (args.ralph?.action === "watches") {
      return args.ralph.watchAction === "run";
    }
    return ["run", "resume", "create", "interview"].includes(
      args.ralph?.action ?? "",
    );
  }
  return AGENT_RUNTIME_COMMANDS.has(args.command);
};

const closeAgentRuntimeResources = async (
  args: ParsedCliArgs,
): Promise<void> => {
  if (!usesAgentRuntime(args)) return;

  const [{ closeAllBrowserSessions }, { mcpClientManager }] = await Promise.all(
    [
      import("../core/_helpers/browser-tool-definitions.js"),
      import("../core/mcp/client.js"),
    ],
  );
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const closed = await Promise.race([
      Promise.all([
        closeAllBrowserSessions(),
        mcpClientManager.closeAll(),
      ]).then(() => true),
      new Promise<false>((resolve) => {
        timeout = setTimeout(
          () => resolve(false),
          AGENT_RUNTIME_SHUTDOWN_GRACE_MS,
        );
      }),
    ]);
    if (!closed)
      writeStderrLine("Agent resource shutdown timed out after 5 seconds.");
  } finally {
    clearTimeout(timeout);
  }
};

const runParsedCliCommand = async (args: ParsedCliArgs): Promise<void> => {
  const isInternalProviderProcess =
    args.command === "provider-sync" ||
    (args.command === "mcp" &&
      (args.mcp?.action === "proxy" ||
        args.mcp?.action === "broker" ||
        args.mcp?.action === "presence" ||
        args.mcp?.action === "serve" ||
        args.mcp?.action === "connect"));
  const isLocalRalphCommand =
    args.command === "ralph" && !usesAgentRuntime(args);
  const isSchedulerManagementCommand =
    args.command === "scheduler" &&
    !(args.scheduler && SCHEDULER_EXECUTOR_ACTIONS.has(args.scheduler.action));
  if (
    args.command !== "help" &&
    args.command !== "update" &&
    args.command !== "instructions" &&
    args.command !== "memory" &&
    args.command !== "knowledge" &&
    args.command !== "research" &&
    args.command !== "skills" &&
    args.command !== "mcp-apps" &&
    args.command !== "live-voice" &&
    args.command !== "run-detection" &&
    args.command !== "commit-message" &&
    args.command !== "speech" &&
    args.command !== "cloud" &&
    !isInternalProviderProcess &&
    !isLocalRalphCommand &&
    !isSchedulerManagementCommand
  ) {
    const { ensureAutomaticProviderSync } =
      await import("./_helpers/cli-provider-sync-commands.js");
    await ensureAutomaticProviderSync(
      resolveCliWorkspaceRoot(args.workspaceRoot),
    ).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      const style = createCliStyle({ isTTY: process.stderr.isTTY === true });
      writeStderrLine(
        `${style.warning("Warning:")} provider synchronization failed: ${message}`,
      );
    });
  }

  switch (args.command) {
    case "cloud": {
      const { runCloudCommand } =
        await import("./_helpers/cli-cloud-commands.js");
      await runCloudCommand(args);
      return;
    }
    case "run-detection": {
      const { detectWorkspaceRunConfigurations } =
        await import("../core/workspace-run-detection.js");
      writeStdoutLine(
        JSON.stringify(
          await detectWorkspaceRunConfigurations(args.workspaceRoot),
        ),
      );
      return;
    }
    case "commit-message": {
      const { generateWorkspaceGitCommitMessage } =
        await import("../core/workspace-git-commit-message.js");
      writeStdoutLine(
        JSON.stringify(
          await generateWorkspaceGitCommitMessage(
            args.workspaceRoot,
            args.commitMessage!.repositoryRoot,
          ),
        ),
      );
      return;
    }
    case "live-voice": {
      const { runLiveVoiceCommand } =
        await import("./_helpers/cli-live-voice.js");
      await runLiveVoiceCommand(args);
      return;
    }
    case "mcp-apps": {
      const { runMcpAppsCommand } = await import("./_helpers/cli-mcp-apps.js");
      await runMcpAppsCommand(args);
      return;
    }
    case "skills": {
      const { runSkillsCommand } = await import("./_helpers/cli-skills.js");
      await runSkillsCommand(args);
      return;
    }
    case "knowledge":
    case "research": {
      const { runWorkspaceLibraryCommand } =
        await import("./_helpers/cli-workspace-library.js");
      await runWorkspaceLibraryCommand(args);
      return;
    }
    case "speech": {
      const { runSpeechCommand } = await import("./_helpers/cli-speech.js");
      await runSpeechCommand(args);
      return;
    }
    case "update": {
      const { runUpdateCommand } =
        await import("./_helpers/cli-update-commands.js");
      await runUpdateCommand(args);
      return;
    }
    case "media-flow-agent": {
      const { runMediaFlowAgentCommand } =
        await import("./_helpers/cli-media-flow-agent.js");
      await runMediaFlowAgentCommand(args);
      return;
    }
    case "help": {
      writeStdoutLine(getHelpText(args.helpTopic));
      return;
    }
    case "set-api": {
      const { printSetApiSummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printSetApiSummary(args);
      return;
    }
    case "set-global-memory": {
      const { printSetGlobalMemorySummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printSetGlobalMemorySummary(args);
      return;
    }
    case "set-default-model": {
      const { printDefaultModelSummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printDefaultModelSummary(args);
      return;
    }
    case "config": {
      const { runConfigCommand } =
        await import("./_helpers/cli-config-commands.js");
      await runConfigCommand(args);
      return;
    }
    case "memory": {
      const { printMemorySummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printMemorySummary(args);
      return;
    }
    case "chat": {
      const { runInteractiveChat } = await import("./_helpers/cli-chat.js");
      await runInteractiveChat(args);
      return;
    }
    case "interview": {
      const { printTaskInterviewSummary } =
        await import("./_helpers/cli-interview-commands.js");
      await printTaskInterviewSummary(args);
      return;
    }
    case "inspect": {
      const { printCustomizationSummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printCustomizationSummary(args);
      return;
    }
    case "instructions": {
      const { printInstructionSummary } =
        await import("./_helpers/cli-instruction-commands.js");
      await printInstructionSummary(args);
      return;
    }
    case "tools": {
      const { printToolSummary } =
        await import("./_helpers/cli-summary-commands.js");
      await printToolSummary(args);
      return;
    }
    case "ralph": {
      const { printRalphSummary } =
        await import("./_helpers/cli-ralph-commands.js");
      await printRalphSummary(args);
      return;
    }
    case "scheduler": {
      const { printSchedulerSummary } =
        await import("./_helpers/cli-scheduler-commands.js");
      await printSchedulerSummary(args);
      return;
    }
    case "mcp": {
      if (args.mcp?.action === "connect") {
        const { runLocalMcpStdioConnection } =
          await import("../core/local-mcp/stdio.js");
        await runLocalMcpStdioConnection();
        return;
      }
      if (args.mcp?.action === "serve") {
        const { runLocalMcpStdioServer } =
          await import("../core/local-mcp/stdio.js");
        await runLocalMcpStdioServer(args.workspaceRoot, args.mode);
        return;
      }
      const { printMcpSummary } =
        await import("./_helpers/cli-mcp-commands.js");
      await printMcpSummary(args);
      return;
    }
    case "provider-sync": {
      const { printProviderSyncSummary } =
        await import("./_helpers/cli-provider-sync-commands.js");
      await printProviderSyncSummary(args);
      return;
    }
    case "fleet": {
      const { printFleetSummary } =
        await import("./_helpers/cli-fleet-commands.js");
      await printFleetSummary(args);
      return;
    }
    case "run": {
      const { printTaskPreview } = await import("./_helpers/cli-task-run.js");
      await printTaskPreview(args);
      return;
    }
  }
};

export const runCli = async (argv: string[]): Promise<CommandName> => {
  if (argv[0] === "workspace-storage-migrate") {
    if (argv.length !== 2 || !argv[1]?.trim()) {
      throw new Error("Workspace storage migration requires a workspace path.");
    }
    const { ensureWorkspaceStorage } =
      await import("../core/workspace-storage.js");
    await ensureWorkspaceStorage(argv[1]);
    writeStdoutLine(JSON.stringify({ version: 1 }));
    return "config";
  }
  if (argv[0] === "ai-kit") {
    if (argv.length !== 1) {
      throw new Error("The AI kit command takes its request on stdin.");
    }
    const { runAiKitCommand } = await import("../core/ai-kit.js");
    await runAiKitCommand(process.stdin, writeStdoutLine);
    return "config";
  }
  let args = parseCliArgs(argv);
  if (args.task === "-") {
    args = { ...args, task: await readTaskFromStdin() };
  }

  if (args.command === "ralph" && args.ralph?.action === "snapshot") {
    const { loadRalphSnapshot } = await import("../core/ralph-snapshot.js");
    writeStdoutLine(
      JSON.stringify(
        await loadRalphSnapshot(args.workspaceRoot, {
          ...(args.ralph.scope ? { scope: args.ralph.scope } : {}),
        }),
      ),
    );
    return args.command;
  }

  let commandFailure: { error: unknown } | undefined;
  try {
    await trackCliCommand(args.command, () => runParsedCliCommand(args));
  } catch (error) {
    commandFailure = { error };
  }

  try {
    await closeAgentRuntimeResources(args);
  } catch (error) {
    if (!commandFailure) throw error;
    const message = error instanceof Error ? error.message : String(error);
    writeStderrLine(`Agent resource shutdown failed: ${message}`);
  }
  if (commandFailure) throw commandFailure.error;
  return args.command;
};
