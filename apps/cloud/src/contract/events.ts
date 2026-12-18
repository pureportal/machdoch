import { defineEvents } from "@pureportal/webhooks";
import * as z from "zod";
import { issueStates } from "../lib/cloud-contract";
import { SLUG } from "./shared";

const issue = {
  issueId: z.string(),
  identifier: z.string(),
  teamId: z.string(),
  projectId: z.string().nullable(),
};
const task = {
  taskId: z.string(),
  issueId: z.string().nullable(),
  profileId: z.string(),
};

const definitions = {
  "issue.created": {
    description: "An issue was created.",
    data: z.object({ ...issue, state: z.enum(issueStates) }),
  },
  "issue.closed": {
    description: "An issue was completed or canceled.",
    data: z.object({ ...issue, state: z.enum(["complete", "canceled"]) }),
  },
  "task.completed": {
    description: "An agent task succeeded.",
    data: z.object(task),
  },
  "task.failed": {
    description: "An agent task failed or ran out of time.",
    data: z.object({ ...task, state: z.enum(["failed", "timed_out"]) }),
  },
  "pull_request.opened": {
    description: "A pull request was opened in a connected repository.",
    data: z.object({
      pullRequestId: z.string(),
      repository: z.string(),
      number: z.number().int(),
      url: z.url(),
    }),
  },
};

export type CloudEventName = keyof typeof definitions;
export type CloudEventData<N extends CloudEventName> = z.input<
  (typeof definitions)[N]["data"]
>;

export function cloudEventType(name: CloudEventName): string {
  return `${SLUG}.${name}`;
}

export const cloudEvents = defineEvents(
  SLUG,
  Object.entries(definitions).map(([name, definition]) => ({
    type: cloudEventType(name as CloudEventName),
    ...definition,
  })),
);
