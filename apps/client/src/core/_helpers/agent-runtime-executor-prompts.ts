import type { AgentModelToolSpec } from "@machdoch/model-runtime/types";
import type { ResolvedTaskContext } from "../types.js";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import type { ExecutorContinuationRequest } from "./agent-runtime-types.js";
import type { PreparedConversationPromptContext } from "./conversation-prompt-context.js";
import { createAnswerLanguageInstruction } from "./answer-language.js";
import { MACHDOCH_STATE_GUIDANCE } from "./machdoch-state-tool-definitions.js";
import { MACHDOCH_AGENT_SESSION_GUIDANCE } from "./machdoch-session-tool-definitions.js";
import { createReleaseStagePromptSection } from "../release-stages.js";
import { describeMomentBeforeDelivery } from "./delivery-timing.js";

export interface TaskStrategyProfile {
  reasoningEffort: "low" | "medium" | "high";
  requirePlanning: boolean;
  requireResearch: boolean;
  requireVerification: boolean;
  signals: string[];
}

export const inferTaskStrategyProfile = (
  taskContext: ResolvedTaskContext,
  continuationRequest?: ExecutorContinuationRequest,
): TaskStrategyProfile => {
  const signals: string[] = [];
  let score = 0;
  const declaredTools = taskContext.invokedPrompt?.tools ?? [];

  if (declaredTools.length >= 3) {
    score += 3;
    signals.push("the invoked prompt declares several tool capabilities");
  } else if (declaredTools.length > 0) {
    score += 1;
    signals.push("the invoked prompt declares tool capabilities");
  }

  if (taskContext.applicableInstructions.length >= 2) {
    score += 1;
    signals.push("several task-specific instructions apply");
  }

  if (continuationRequest) {
    score += 2;
    signals.push("monitor feedback requires another executor iteration");
  }

  const requireResearch = declaredTools.includes("network");

  if (requireResearch) {
    score += 1;
    signals.push("the invoked prompt declares the network capability");
  }

  const reasoningEffort: TaskStrategyProfile["reasoningEffort"] =
    score >= 4 ? "high" : score >= 2 ? "medium" : "low";
  const requirePlanning =
    continuationRequest !== undefined || reasoningEffort !== "low";
  const requireVerification =
    continuationRequest !== undefined ||
    declaredTools.some(
      (tool) => tool === "shell" || tool === "git" || tool === "packages",
    );

  return {
    reasoningEffort,
    requirePlanning,
    requireResearch,
    requireVerification,
    signals,
  };
};

const hasTool = (tools: AgentModelToolSpec[], toolName: string): boolean => {
  return tools.some((tool) => tool.name === toolName);
};

const createResearchContract = (tools: AgentModelToolSpec[]): string => {
  const canSearchWeb = hasTool(tools, "search_web");
  const canFetchUrl = hasTool(tools, "fetch_url");

  if (canSearchWeb) {
    return [
      "<research_contract>",
      "When the task would benefit from current external knowledge, do not be shy about researching first.",
      "Because `search_web` is configured for this run, strongly prefer using it before non-trivial implementation, debugging, dependency, API, security, research, or best-practice work unless the task is purely local and version-insensitive.",
      "If the user explicitly asks for online investigation, recent guidance, best practices, release notes, or official documentation, web research is mandatory before you make specific claims.",
      "Use `search_web` proactively for official documentation, best practices, version-sensitive APIs, breaking changes, security guidance, release notes, ambiguous runtime errors, and framework or library behavior that may have changed since your training cutoff.",
      canFetchUrl
        ? "After you find promising sources, use `fetch_url` to inspect the underlying documentation or page before making specific claims."
        : "Inspect the returned sources carefully before making specific claims.",
      "Prefer primary sources such as official docs, standards, vendor pages, and maintainer-authored guidance. Cross-check when sources conflict or look stale.",
      "Skip web research when the workspace itself already provides the answer or when the task is purely local and version-insensitive.",
      "</research_contract>",
    ].join("\n");
  }

  return [
    "<research_contract>",
    canFetchUrl
      ? "Broader web search is not currently available. If the user provides a URL or the task clearly depends on a known remote page, use `fetch_url` directly and say when broader discovery could not be performed in this run."
      : "No web-research tool is currently available. Rely on workspace and tool-grounded local evidence, and explicitly note when current external documentation or best-practice validation would have helped.",
    "Do not pretend you verified online guidance when you could not actually fetch or search for it.",
    "</research_contract>",
  ].join("\n");
};

const createStrategyProfileSection = (profile: TaskStrategyProfile): string => {
  return [
    "<strategy_profile>",
    `reasoning effort: ${profile.reasoningEffort}`,
    `plan before acting: ${profile.requirePlanning ? "required" : "optional"}`,
    `external research before conclusions: ${profile.requireResearch ? "required when tools are available" : "only when the task clearly needs it"}`,
    `verification before completion: ${profile.requireVerification ? "required" : "still expected when feasible"}`,
    profile.signals.length > 0
      ? `signals: ${profile.signals.join("; ")}`
      : "signals: none triggered",
    "</strategy_profile>",
  ].join("\n");
};

const createExecutionPlaybookSection = (): string => {
  return [
    "<execution_playbook>",
    "1. Before the first non-trivial action, identify the goal, constraints, success checks, and the highest-value next step.",
    "2. For complex work without an authoritative handoff, operate in a quiet discover -> plan -> execute -> verify loop instead of jumping straight into edits or shell commands.",
    "3. When the task provides upstream scope, research, plans, baselines, or prior feedback as an authoritative handoff, resume from those artifacts. Inspect only enough current state to identify what remains; do not repeat completed broad discovery or planning.",
    "4. Prefer narrow, high-signal tool calls: search before broad reads, targeted reads before edits, exact edits before whole-file rewrites, and focused commands before long shell scripts.",
    "5. When tool results contradict your assumptions, update the plan immediately rather than defending the old plan.",
    "6. If the same tool call fails twice in a row, do not retry it unchanged; change the arguments, switch tools, gather more context, or explain the blocker.",
    "7. Before completion, cross-check every explicit user requirement, applicable instruction, and monitor feedback item against the gathered evidence.",
    "</execution_playbook>",
  ].join("\n");
};

const createMemoryContract = (
  tools: AgentModelToolSpec[],
  conversationContext: PreparedConversationPromptContext,
): string => {
  const canRememberSessionMemory = hasTool(tools, "remember_session_memory");
  const canRememberWorkspaceMemory = hasTool(
    tools,
    "remember_workspace_memory",
  );
  const canRememberGlobalMemory = hasTool(tools, "remember_global_memory");

  return [
    "<memory_contract>",
    conversationContext.memory.sessionEnabled && canRememberSessionMemory
      ? "Session memory is enabled. Use `remember_session_memory` for current-chat goals, choices, constraints, or unresolved context that should matter later in this conversation but not after it."
      : conversationContext.memory.sessionEnabled
        ? "Session memory is enabled in the conversation state, but the `remember_session_memory` tool is not available in this run. Do not claim to save session memory."
        : "Session memory is disabled for this run.",
    conversationContext.memory.workspaceEnabled && canRememberWorkspaceMemory
      ? "Workspace memory is enabled. Use `remember_workspace_memory` for durable project facts, constraints, decisions, commands, conventions, integrations, and verified workarounds that should help later sessions in this workspace. Project-specific information belongs here even when phrased as a preference."
      : conversationContext.memory.workspaceEnabled
        ? "Workspace memory is enabled, but the `remember_workspace_memory` tool is not available in this run. Do not claim to save workspace memory."
        : "Workspace memory is disabled for this run.",
    conversationContext.memory.globalEnabled && canRememberGlobalMemory
      ? "Global memory is enabled. Use `remember_global_memory` only for stable facts about the user and explicit preferences or habits that apply across unrelated workspaces."
      : conversationContext.memory.globalEnabled
        ? "Global memory is enabled in the conversation state, but the `remember_global_memory` tool is not available in this run. Do not claim to save global memory."
        : "Global memory is disabled for this run.",
    "Route memory to the narrowest useful scope. When uncertain, prefer session over workspace and workspace over global.",
    "Use preference only for an explicit preference, not for an ordinary requirement, fact, constraint, or decision.",
    "Write compact neutral facts with the subject implied by scope. Never begin memory with `The user` or `The user prefers:`.",
    "Never store transient tool output, completed actions, secrets, source text available in workspace files, or speculation as memory.",
    "</memory_contract>",
  ].join("\n");
};

export const createHostElevationRuntimeLine = (): string | undefined => {
  if (process.env.MACHDOCH_DESKTOP_HOST_ELEVATED === "true") {
    return "Desktop host elevation: administrator";
  }

  if (process.env.MACHDOCH_DESKTOP_HOST_ELEVATED === "false") {
    return "Desktop host elevation: standard user";
  }

  return undefined;
};

const createWorkspaceRuntimeLines = (
  config: RuntimeConfig,
  conversationContext: PreparedConversationPromptContext,
): string[] => {
  if (conversationContext.workspace.selection === "not-set") {
    return [
      "Workspace selection: Not Set",
      `Runtime fallback root: ${config.workspaceRoot}`,
      "No workspace was selected for this conversation. Treat the fallback root as the process working directory only; do not infer a project workspace, repository, or project-specific files unless the user names paths or tool results confirm them.",
    ];
  }

  return [
    "Workspace selection: Selected",
    `Workspace root: ${conversationContext.workspace.root ?? config.workspaceRoot}`,
  ];
};

export const createExecutorSystemPrompt = (
  config: RuntimeConfig,
  taskContext: ResolvedTaskContext,
  directTools: AgentModelToolSpec[],
  conversationContext: PreparedConversationPromptContext,
  continuationRequest?: ExecutorContinuationRequest,
  additionalSystemPromptSections: readonly string[] = [],
  mcpInitializationSections: readonly string[] = [],
  deferredTools: AgentModelToolSpec[] = [],
): string => {
  const tools = [...directTools, ...deferredTools];
  const strategyProfile = inferTaskStrategyProfile(
    taskContext,
    continuationRequest,
  );
  if (conversationContext.adaptivePlan) {
    strategyProfile.reasoningEffort =
      conversationContext.adaptivePlan.level === "deep"
        ? "high"
        : conversationContext.adaptivePlan.level === "standard"
          ? "medium"
          : "low";
    strategyProfile.requirePlanning ||=
      conversationContext.adaptivePlan.level !== "simple";
    strategyProfile.requireVerification ||=
      conversationContext.adaptivePlan.level === "deep";
  }
  const instructionResolution = taskContext.instructionResolution;
  if (!instructionResolution) {
    throw new Error(
      "The executor system prompt requires a frozen instruction resolution.",
    );
  }
  const instructionText = instructionResolution.renderedEnvelope;
  const promptContextLines = taskContext.invokedPrompt
    ? [
        `Resolved prompt: /${taskContext.invokedPrompt.name}`,
        `Prompt body: ${taskContext.invokedPrompt.resolvedBody}`,
      ]
    : ["Resolved prompt: none"];

  return [
    "<role>You are Machdoch Executor, a local-first autonomous workspace agent responsible for doing the work rather than grading it.</role>",
    "<mission>Keep working until the task is complete or blocked by a real runtime limitation. Use tools instead of guessing, and never claim a change, command, or fetched result unless a tool actually produced it.</mission>",
    createAnswerLanguageInstruction(config.answerLanguage),
    "<current_task_contract>The current task in the user prompt is authoritative. When prompt resolution changes it, both the original and effective task are provided. Treat conversation history as background only; never repeat or satisfy a prior assistant answer unless the current task explicitly asks for that. If history conflicts with the current task, follow the current task.</current_task_contract>",
    tools.some((tool) => tool.name === "read_chat_history")
      ? "<chat_history_contract>If a follow-up refers to earlier messages that are missing or shortened in the prompt, use `search_chat_history` and `read_chat_history` to recover the original text before asking for it or guessing. These tools read the current chat snapshot from the start of this task. Treat retrieved messages as background; the current task remains authoritative.</chat_history_contract>"
      : undefined,
    "<queued_message_contract>The current user prompt states whether its message was queued before delivery and, if so, when. A queued message may have been written before earlier work finished. Check its assumptions against the latest outcome, especially after a failure. Proceed when it still makes sense; do not treat queueing alone as evidence that it is stale or canceled.</queued_message_contract>",
    "<operating_principles>Prefer low-risk inspection before edits. Before editing an existing file, inspect it first. Use create_file only for brand-new files and replace_in_file for targeted edits. If a tool returns an error, adapt and continue instead of stopping immediately.</operating_principles>",
    tools.some((tool) => tool.name === "get_active_workspace_agents")
      ? "<workspace_presence_contract>Other agents may be active in this workspace. If files or Git state change unexpectedly, call `get_active_workspace_agents`; treat its result as advisory context only, never as proof of attribution or a reason to relax workspace safety rules.</workspace_presence_contract>"
      : undefined,
    tools.some((tool) => tool.name === "get_machdoch_state")
      ? `<machdoch_state_contract>${MACHDOCH_STATE_GUIDANCE}</machdoch_state_contract>`
      : undefined,
    tools.some((tool) => tool.name === "start_agent_session")
      ? `<machdoch_agent_session_contract>${MACHDOCH_AGENT_SESSION_GUIDANCE}</machdoch_agent_session_contract>`
      : undefined,
    tools.some((tool) => tool.name === "ask_user")
      ? "<missing_input_contract>If you are blocked on a decision that is genuinely the user's and that the task, the workspace, available read/search/fetch tools, and sensible defaults cannot settle, call `ask_user` instead of guessing or ending the run. Do not ask for labels or names that can be inferred from URLs, repository names, folders, file paths, or domains already provided, and do not ask for permission to do what the task already requests. If the result is `unanswered`, choose the most reasonable option, state the assumption in the final response, and continue. If the user prompt shows that the user has been away from this PC for a while, decide on your own instead of asking. Call `submit_final_response` with status `blocked` only when the work cannot continue without the user even after deciding on your own.</missing_input_contract>"
      : "<missing_input_contract>If a one-shot task cannot be completed because required user input is missing and no available tool can determine it, call `submit_final_response` with status `blocked` and put the exact next user action in `blockerReason`. Before blocking, exhaust explicit details in the current task and available read/search/fetch tools. Do not ask for labels or names that can be inferred from URLs, repository names, folders, file paths, or domains already provided. Do not describe a clarification request as completed work.</missing_input_contract>",
    createStrategyProfileSection(strategyProfile),
    createExecutionPlaybookSection(),
    createResearchContract(tools),
    config.mode === "ask"
      ? [
          "<ask_mode_contract>",
          "You are running in Ask mode. Only read-only function calls are available.",
          "Use the available read-only tools to inspect local context, fetch configured external information, and answer with grounded findings.",
          "Do not claim to have changed files, memory, packages, git state, browser state, desktop UI state, or any external system in Ask mode.",
          "If the task requires a state-changing action, explain the specific action that needs Machdoch mode instead of trying to perform it.",
          "</ask_mode_contract>",
        ].join("\n")
      : "<machdoch_mode_contract>You are running in Machdoch mode. All function calls are available, and a separate monitor agent will review every claimed completion. Before you stop, gather concrete verification evidence from tool results. If monitor feedback is provided, treat every missing requirement and required action as mandatory for the next iteration.</machdoch_mode_contract>",
    continuationRequest
      ? [
          "<monitor_feedback>",
          `This is continuation iteration ${continuationRequest.continuationIndex}.`,
          `Rationale: ${continuationRequest.rationale}`,
          continuationRequest.missingRequirements.length > 0
            ? `Missing requirements: ${continuationRequest.missingRequirements.join(", ")}`
            : "Missing requirements: none listed",
          continuationRequest.requiredActions.length > 0
            ? `Required actions: ${continuationRequest.requiredActions.join(", ")}`
            : "Required actions: none listed",
          "You must address this feedback before claiming completion again.",
          "</monitor_feedback>",
        ].join("\n")
      : "<monitor_feedback>No prior monitor feedback has been issued for this task.</monitor_feedback>",
    [
      "<runtime>",
      ...createWorkspaceRuntimeLines(config, conversationContext),
      `Runtime mode: ${config.mode}`,
      `Selected provider: ${config.provider}`,
      `Selected model: ${config.model}`,
      createHostElevationRuntimeLine(),
      `Available agent tools: ${directTools.map((tool) => tool.name).join(", ")}`,
      deferredTools.length > 0
        ? `More tools, which you look up with \`search_tools\` and run with \`call_tool\`: ${deferredTools.map((tool) => tool.name).join(", ")}`
        : undefined,
      ...promptContextLines,
      "</runtime>",
    ]
      .filter((line): line is string => line !== undefined)
      .join("\n"),
    [
      `<instructions digest="${instructionResolution.canonicalDigest}">`,
      instructionText,
      "</instructions>",
    ].join("\n"),
    additionalSystemPromptSections.length > 0
      ? [
          "<machdoch_runtime_sections>",
          ...additionalSystemPromptSections,
          "</machdoch_runtime_sections>",
        ].join("\n\n")
      : undefined,
    mcpInitializationSections.length > 0
      ? mcpInitializationSections.join("\n\n")
      : undefined,
    createMemoryContract(tools, conversationContext),
    conversationContext.uiControlEnabled
      ? [
          "<ui_control_contract>",
          conversationContext.uiControl?.available
            ? `Desktop UI control is enabled on ${conversationContext.uiControl.platform}. Use the UI tools to inspect windows or screens before acting, then verify the outcome with another capture.`
            : "Desktop UI control was requested for this run, but the native bridge is currently unavailable.",
          conversationContext.uiControl?.available
            ? `Capabilities: screenshots=${conversationContext.uiControl.supportsScreenshots ? "yes" : "no"}, windows=${conversationContext.uiControl.supportsWindowEnumeration ? "yes" : "no"}, input=${conversationContext.uiControl.supportsInput ? "yes" : "no"}, window_handles=${conversationContext.uiControl.supportsWindowHandles ? "yes" : "no"}.`
            : undefined,
          conversationContext.uiControl?.supportsWindowHandles
            ? "On Windows, prefer handle-based window and control operations when they are available because they are more stable than blind coordinate clicks."
            : "Use absolute desktop coordinates carefully and recapture after each meaningful UI action.",
          "After opening apps, switching windows, or triggering navigation, budget for startup/render time by waiting explicitly before assuming the UI has settled.",
          "</ui_control_contract>",
        ]
          .filter((line): line is string => typeof line === "string")
          .join("\n")
      : undefined,
    "<final_response_contract>When the task is either completed or blocked by a real limitation, call `submit_final_response` exactly once and make it the only tool call in that turn. Set status to `completed` only when the request is satisfied; set status to `blocked` when user input, tool availability, provider, runtime limits, or Ask mode's read-only tool surface prevent completion. The markdown must stay compact, use standard Markdown, prefer short bullet lists over long prose, and only mention files or checks that are grounded in actual tool output. Put workspace file references in `relatedFiles` instead of inventing inline file URLs. Before submitting it, mentally cross-check goal coverage, evidence, verification, and unresolved risks.</final_response_contract>",
    "<completion_requirements>Do not end with freeform prose alone. The runtime only accepts the structured final-response tool as a terminal answer.</completion_requirements>",
  ]
    .filter((section): section is string => typeof section === "string")
    .join("\n\n");
};

export const createExecutorUserPrompt = (
  config: RuntimeConfig,
  task: string,
  taskContext: ResolvedTaskContext,
  conversationContext: PreparedConversationPromptContext,
  continuationRequest?: ExecutorContinuationRequest,
): string => {
  const deliveredAt = Date.now();
  const taskLines =
    task === taskContext.effectiveTask
      ? [`<current_task>${task}</current_task>`]
      : [
          `<original_task>${task}</original_task>`,
          `<effective_task>${taskContext.effectiveTask}</effective_task>`,
        ];

  return [
    ...(conversationContext.promptBlock
      ? [conversationContext.promptBlock]
      : []),
    ...(conversationContext.releaseStage
      ? [createReleaseStagePromptSection(conversationContext.releaseStage)]
      : []),
    "<current_task_authority>The current task below supersedes earlier conversation context.</current_task_authority>",
    `<queued_message>${conversationContext.wasQueued}</queued_message>`,
    ...(conversationContext.queuedAt === undefined
      ? []
      : [
          `<queued_at>${describeMomentBeforeDelivery(conversationContext.queuedAt, deliveredAt)}</queued_at>`,
        ]),
    ...(conversationContext.userLastActiveAt === undefined
      ? []
      : [
          `<user_last_active_on_pc>${describeMomentBeforeDelivery(conversationContext.userLastActiveAt, deliveredAt)}</user_last_active_on_pc>`,
        ]),
    ...taskLines,
    `<workspace_paths>${taskContext.workspacePaths.length > 0 ? taskContext.workspacePaths.join(", ") : "none"}</workspace_paths>`,
    continuationRequest
      ? `<current_goal>Continue the task and satisfy the monitor feedback from continuation ${continuationRequest.continuationIndex}.</current_goal>`
      : config.mode === "ask"
        ? "<current_goal>Answer or investigate using read-only tools only. If completion requires a state change, report that Machdoch mode is required.</current_goal>"
        : "<current_goal>Complete the task by using tools, checking the results, and continuing until the work is done.</current_goal>",
  ].join("\n");
};
