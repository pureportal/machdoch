import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import {
  pulseInstructionsInputSchema,
  pulseJobStates,
  pulseWriteInputSchema,
} from "../lib/cloud-pulse-contract";
import { cloudId } from "../lib/cloud-contract";
import { UNTRUSTED } from "./shared";

const TAG = "Pulse";
const AREA = "projects";

export const pulseInstructions = z.object({
  instructions: z.string().describe(UNTRUSTED),
  custom: z
    .boolean()
    .describe("false when the organization uses the default instructions."),
});

export const pulseJob = z.object({
  id,
  projectIds: z.array(id),
  state: z.enum(pulseJobStates),
  detail: z.string().describe(UNTRUSTED),
  error: z.string().nullable(),
  chatId: id.nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

export const pulseContract = {
  getInstructions: operation({
    method: "GET",
    path: "/pulse-instructions",
    operationId: "get_pulse_instructions",
    summary: "Get Pulse instructions",
    description:
      "Returns the Markdown instructions the agent follows when it drafts project updates for Pulse.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(pulseInstructions),
  updateInstructions: operation({
    method: "PUT",
    path: "/pulse-instructions",
    operationId: "update_pulse_instructions",
    summary: "Change Pulse instructions",
    description:
      "Replaces the organization's Pulse instructions. An empty text restores the default. Needs permission to manage AI.",
    tag: TAG,
    area: AREA,
  })
    .input(pulseInstructionsInputSchema)
    .output(pulseInstructions),
  listJobs: operation({
    method: "GET",
    path: "/pulse-jobs",
    operationId: "list_pulse_jobs",
    summary: "List your Pulse drafts",
    description:
      "Lists the project update drafts you started in the last day, newest first.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(pulseJob)),
  getJob: operation({
    method: "GET",
    path: "/pulse-jobs/{jobId}",
    operationId: "get_pulse_job",
    summary: "Get a Pulse draft job",
    description:
      "Returns one of your Pulse draft jobs. state is waiting until the agent finishes.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        jobId: cloudId.describe("Pulse job ID from start_pulse_job."),
      }),
    )
    .output(pulseJob),
  startJob: operation({
    method: "POST",
    path: "/pulse-jobs",
    operationId: "start_pulse_job",
    summary: "Draft project updates",
    description:
      "Has an agent draft one project update per project from recent work. The drafts appear on each project when the job succeeds. Choose providerId and model with list_ai_models.",
    tag: TAG,
    area: AREA,
    scope: "mcp:execute",
    successStatus: 201,
    synonyms: ["write status update", "summarize project"],
  })
    .input(pulseWriteInputSchema)
    .output(pulseJob),
};
