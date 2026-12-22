import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { issueId, UNTRUSTED } from "./shared";

const TAG = "Planning poker";
const AREA = "issues";

const roundId = id.describe(
  "Poker round ID. Find rounds with list_poker_rounds.",
);
const card = z
  .string()
  .min(1)
  .max(16)
  .describe("Card label from the round's scale.");
const roundStatuses = ["voting", "revealed", "decided", "closed"] as const;

export const pokerRound = entity({
  issueId: id,
  facilitatorId: id,
  status: z.enum(roundStatuses),
  generation: z
    .number()
    .int()
    .describe("Counts restarts. Votes belong to one generation."),
  scale: z.array(
    z.object({ label: z.string(), points: z.number().nullable() }),
  ),
  stale: z
    .boolean()
    .describe("The issue changed since voting began; restart the round."),
  votes: z
    .array(
      z.object({
        userId: id,
        name: z.string(),
        card: z
          .string()
          .nullable()
          .describe("Hidden until the votes are revealed, except your own."),
      }),
    )
    .describe("Votes of the current generation."),
  decision: z.string().nullable(),
  rationale: z.string().nullable().describe(UNTRUSTED),
  revision: z.number().int().positive(),
});

const roundAction = (
  path: string,
  operationId: string,
  summary: string,
  description: string,
) =>
  operation({
    method: "POST",
    path: `/poker-rounds/{roundId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ roundId }))
    .output(pokerRound);

export const pokerContract = {
  list: operation({
    method: "GET",
    path: "/issues/{issueId}/poker-rounds",
    operationId: "list_poker_rounds",
    summary: "List an issue's poker rounds",
    description:
      "Lists the planning poker rounds of an issue, the active round first.",
    tag: TAG,
    area: AREA,
    synonyms: ["estimation sessions"],
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(pokerRound)),
  get: operation({
    method: "GET",
    path: "/poker-rounds/{roundId}",
    operationId: "get_poker_round",
    summary: "Get a poker round",
    description: "Returns a planning poker round with its votes.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ roundId }))
    .output(pokerRound),
  start: operation({
    method: "POST",
    path: "/issues/{issueId}/poker-rounds",
    operationId: "start_poker_round",
    summary: "Start planning poker",
    description:
      "Starts a planning poker round for an issue with its team's estimate scale. You become the facilitator. An issue has at most one active round.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["estimate issue", "story points vote"],
  })
    .input(z.object({ issueId }))
    .output(pokerRound),
  vote: operation({
    method: "POST",
    path: "/poker-rounds/{roundId}/votes",
    operationId: "vote_poker_round",
    summary: "Vote in planning poker",
    description:
      "Casts or changes your vote while the round is voting. Others see it only after the facilitator reveals the votes.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ roundId, card }))
    .output(pokerRound),
  reveal: roundAction(
    "reveal",
    "reveal_poker_votes",
    "Reveal poker votes",
    "Shows every vote of the round. Facilitator only.",
  ),
  restart: roundAction(
    "restart",
    "restart_poker_round",
    "Restart a poker round",
    "Clears the votes and starts voting again on the issue as it is now, with the team's current scale. Facilitator only.",
  ),
  close: roundAction(
    "close",
    "close_poker_round",
    "Close a poker round",
    "Ends the round without recording an estimate. Facilitator only.",
  ),
  takeOver: roundAction(
    "takeover",
    "take_over_poker_round",
    "Take over facilitating",
    "Makes you the facilitator of an active round. Needs permission to manage teams.",
  ),
  decide: operation({
    method: "POST",
    path: "/poker-rounds/{roundId}/decision",
    operationId: "decide_poker_estimate",
    summary: "Record the poker estimate",
    description:
      "Sets the issue's estimate to the chosen card after the votes are revealed and ends the round. Facilitator only.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        roundId,
        card,
        rationale: z.string().trim().max(4_000).default(""),
      }),
    )
    .output(pokerRound),
};
