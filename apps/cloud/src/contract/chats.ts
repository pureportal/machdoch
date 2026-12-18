import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { agentHandoffInputSchema } from "../lib/agent-handoff";
import { agentRelaySources } from "../lib/agent-relay";
import {
  agentActionResultKinds,
  agentActionStates,
  agentEntityKinds,
  chatContextKinds,
  chatMessageSchema,
  chatRetrySchema,
  chatStates,
  chatUpdateSchema,
} from "../lib/cloud-chat-contract";
import { cloudId } from "../lib/cloud-contract";
import { loopHarnesses, loopPlacements } from "../lib/cloud-loop-contract";
import { UNTRUSTED } from "./shared";

const AGENT = {
  tag: "Agent chats",
  area: "agent",
  mcp: "excluded",
  reason:
    "Conversations with the in-app agent are for people in the app; connected agents call the tools directly.",
} as const;

const count = z.number().int();
const chatId = cloudId.describe(
  "Conversation ID. Find conversations with list_chats.",
);
const turnId = cloudId.describe("Response ID from get_chat.");

const chat = z.object({
  id,
  title: z.string().describe(UNTRUSTED),
  revision: count,
  updatedAt: z.iso.datetime(),
  context: z.array(
    z.object({
      kind: z.enum(chatContextKinds),
      id: z.string(),
      label: z.string(),
      title: z.string().nullable().describe(UNTRUSTED),
      turnSequence: count,
    }),
  ),
});

const agentSession = chat.extend({
  state: z.enum(chatStates),
  startedAt: z.iso.datetime(),
});

const action = z
  .looseObject({
    id: z.string(),
    kind: z.string(),
    state: z.enum(agentActionStates),
    title: z.string(),
    fields: z.array(
      z.object({
        label: z.string(),
        value: z.string().describe(UNTRUSTED),
        markdown: z.literal(true).optional(),
      }),
    ),
    error: z.string().nullable(),
    result: z
      .object({
        kind: z.enum(agentActionResultKinds),
        id: z.string(),
        label: z.string(),
        href: z.string().optional(),
      })
      .nullable(),
  })
  .describe("A change the agent proposed. Further fields depend on kind.");

const turn = z.object({
  id,
  sequence: count,
  providerId: z.string(),
  model: z.string(),
  prompt: z.string().describe(UNTRUSTED),
  answer: z.string().describe(UNTRUSTED),
  state: z.enum(chatStates),
  revision: count,
  errorCode: z.string().nullable(),
  requestId: z.string(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  steps: z.array(
    z.object({
      id: z.string(),
      tool: z.string(),
      label: z.string(),
      failed: z.boolean(),
      entities: z
        .array(
          z.object({
            kind: z.enum(agentEntityKinds),
            id: z.string(),
            label: z.string(),
          }),
        )
        .optional(),
    }),
  ),
  actions: z.array(action),
  question: z
    .object({ text: z.string(), options: z.array(z.string()) })
    .nullable(),
  attachments: z.array(
    z.object({
      id,
      name: z.string().describe(UNTRUSTED),
      mime: z.string(),
      kind: z.enum(["image", "video", "document", "file"]),
      byteLength: count,
      width: count.nullable(),
      height: count.nullable(),
      url: z.string(),
    }),
  ),
  handoffs: z.array(
    z.object({
      id,
      runId: id,
      placement: z.enum(loopPlacements).exclude(["automatic"]),
      harness: z.enum(loopHarnesses),
      model: z.string(),
      deviceName: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  relay: z
    .object({
      source: z.enum(agentRelaySources),
      author: z.string(),
      url: z.string().nullable(),
    })
    .nullable(),
});

const submission = z.object({ chatId: id, turnId: id, requestId: id });

const handoffOptions = z.object({
  subject: z
    .object({ kind: z.enum(["issue", "project"]), id, label: z.string() })
    .nullable(),
  profiles: z.array(z.object({ id, name: z.string(), target: z.string() })),
  devices: z.array(z.object({ id, name: z.string(), profileId: id })),
  providers: z.array(
    z.object({
      id,
      name: z.string(),
      kind: z.string(),
      models: z.array(z.string()),
    }),
  ),
  defaults: z.object({
    placement: z.enum(loopPlacements).nullable(),
    harness: z.enum(loopHarnesses).nullable(),
    model: z.string().nullable(),
  }),
});

export const chatsContract = {
  list: operation({
    method: "GET",
    path: "/chats",
    operationId: "list_chats",
    summary: "List conversations",
    description:
      "Lists your conversations with the agent, most recently active first.",
    ...AGENT,
  })
    .input(z.object(cursorQuery))
    .output(page(chat)),
  get: operation({
    method: "GET",
    path: "/chats/{chatId}",
    operationId: "get_chat",
    summary: "Get a conversation",
    description:
      "Returns a conversation with its latest 20 responses. Pass beforeSequence for older ones.",
    ...AGENT,
  })
    .input(
      z.object({
        chatId,
        beforeSequence: z.coerce.number().int().positive().optional(),
      }),
    )
    .output(z.object({ chat, turns: z.array(turn) })),
  start: operation({
    method: "POST",
    path: "/chats",
    operationId: "start_chat",
    summary: "Start a conversation",
    description:
      "Sends the first message of a new conversation. The answer arrives in get_chat.",
    ...AGENT,
    scope: "mcp:execute",
    successStatus: 201,
  })
    .input(chatMessageSchema)
    .output(submission),
  send: operation({
    method: "POST",
    path: "/chats/{chatId}/messages",
    operationId: "send_chat_message",
    summary: "Send a message",
    description:
      "Adds a message to a conversation. The answer arrives in get_chat.",
    ...AGENT,
    scope: "mcp:execute",
    successStatus: 201,
  })
    .input(chatMessageSchema.extend({ chatId }))
    .output(submission),
  update: operation({
    method: "PATCH",
    path: "/chats/{chatId}",
    operationId: "update_chat",
    summary: "Rename or archive a conversation",
    description: "Renames a conversation or archives it.",
    ...AGENT,
  })
    .input(
      chatUpdateSchema
        .extend({ chatId })
        .refine((input) => input.title !== undefined || input.archived, {
          message: "Rename or archive the conversation.",
        }),
    )
    .output(z.object({ id, revision: count })),
  sessions: operation({
    method: "GET",
    path: "/agent-sessions",
    operationId: "get_agent_sessions",
    summary: "Get agent sessions",
    description:
      "Returns your conversations with a running response and the most recent finished ones.",
    ...AGENT,
  })
    .input(z.object({}))
    .output(
      z.object({
        running: z.array(agentSession),
        recent: z.array(agentSession),
      }),
    ),
  handoffOptions: operation({
    method: "GET",
    path: "/chat-turns/{turnId}/handoff-options",
    operationId: "get_handoff_options",
    summary: "Get handoff options",
    description:
      "Returns where a response can run again as a task: the issue or project, execution profiles, linked devices and models.",
    ...AGENT,
  })
    .input(z.object({ turnId }))
    .output(handoffOptions),
  startHandoff: operation({
    method: "POST",
    path: "/agent-handoffs",
    operationId: "start_agent_handoff",
    summary: "Run a response as a task",
    description:
      "Starts a task from a response on the chosen executor, harness and model.",
    ...AGENT,
    scope: "mcp:execute",
    successStatus: 201,
  })
    .input(agentHandoffInputSchema)
    .output(z.object({ runId: id })),
  decideAction: operation({
    method: "POST",
    path: "/chat-turns/{turnId}/action-decisions",
    operationId: "decide_agent_action",
    summary: "Apply or dismiss a proposal",
    description:
      "Applies or dismisses a change the agent proposed in a response.",
    ...AGENT,
  })
    .input(
      z.object({
        turnId,
        actionId: z.string().max(200),
        decision: z.enum(["apply", "dismiss"]),
      }),
    )
    .output(action),
  retry: operation({
    method: "POST",
    path: "/chat-turns/{turnId}/retry",
    operationId: "retry_chat_turn",
    summary: "Retry a response",
    description:
      "Answers the latest stopped or failed message again, with the chosen model.",
    ...AGENT,
    scope: "mcp:execute",
  })
    .input(chatRetrySchema.extend({ turnId }))
    .output(submission),
  cancel: operation({
    method: "POST",
    path: "/chat-turns/{turnId}/cancel",
    operationId: "cancel_chat_turn",
    summary: "Stop a response",
    description: "Stops a queued or running response.",
    ...AGENT,
  })
    .input(z.object({ turnId, requestId: cloudId }))
    .output(z.object({ id })),
};
