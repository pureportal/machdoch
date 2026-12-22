import { cursorQuery, id, operation, page } from "@pureportal/api";
import { runStates } from "@machdoch/fleet-protocol/cloud-execution";
import * as z from "zod";
import { issueStates } from "../lib/cloud-contract";
import { inboxKinds } from "../lib/cloud-inbox-contract";
import { untrustedText } from "./shared";

const TAG = "Inbox";
const AREA = "inbox";

const notificationIds = z
  .array(id)
  .min(1)
  .max(100)
  .describe("Notification IDs from list_notifications.");

const notification = z.object({
  id,
  kind: z.enum(inboxKinds),
  detail: untrustedText(240),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
  actor: z.string().nullable(),
  issueId: id.nullable(),
  issueIdentifier: z.string().nullable(),
  issueTitle: z.string().nullable(),
  issueState: z.enum(issueStates).nullable(),
  runId: id.nullable(),
  runTitle: z.string().nullable(),
  runState: z.enum(runStates).nullable(),
  automationRunId: id.nullable(),
  loopId: id.nullable(),
  projectId: id.nullable(),
  projectName: z.string().nullable(),
  connectionId: id.nullable(),
});

const unread = z.object({
  unread: z.number().int().describe("Unread notifications left."),
});

export const inboxContract = {
  list: operation({
    method: "GET",
    path: "/notifications",
    operationId: "list_notifications",
    summary: "List your notifications",
    description:
      "Lists your inbox, newest first: assignments, comments, mentions, finished tasks, pull requests, loop requests, SLA breaches, project update reminders and unusual connected app activity.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["inbox", "mentions", "what needs my attention"],
  })
    .input(
      z.object({
        state: z.enum(["unread", "read"]).optional(),
        ...cursorQuery,
      }),
    )
    .output(page(notification)),
  unread: operation({
    method: "GET",
    path: "/notifications/unread-count",
    operationId: "count_unread_notifications",
    summary: "Count unread notifications",
    description: "Returns how many notifications in your inbox are unread.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(unread),
  markRead: operation({
    method: "POST",
    path: "/notifications/mark-read",
    operationId: "mark_notifications_read",
    summary: "Mark notifications read",
    description: "Marks notifications as read, or as unread with read false.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ ids: notificationIds, read: z.boolean().default(true) }))
    .output(unread),
  markAllRead: operation({
    method: "POST",
    path: "/notifications/mark-all-read",
    operationId: "mark_all_notifications_read",
    summary: "Mark all notifications read",
    description: "Marks every notification in your inbox as read.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(unread),
  dismiss: operation({
    method: "POST",
    path: "/notifications/dismiss",
    operationId: "dismiss_notifications",
    summary: "Dismiss notifications",
    description: "Removes notifications from your inbox.",
    tag: TAG,
    area: AREA,
    synonyms: ["archive notifications", "clear inbox"],
  })
    .input(z.object({ ids: notificationIds }))
    .output(unread),
};
