import type { PokerRound } from "../../lib/cloud-contract";
import { entityLinks } from "../pureportal/entities";

export function pokerRoundView(origin: string, round: PokerRound) {
  return {
    id: round.id,
    ...entityLinks(origin, "poker_round", round.id),
    title: `Estimate for ${round.issueIdentifier}`,
    createdAt: round.createdAt,
    updatedAt: round.updatedAt,
    issueId: round.issueId,
    facilitatorId: round.facilitatorId,
    status: round.status,
    generation: round.generation,
    scale: round.scale,
    stale: round.stale,
    votes: round.votes,
    decision: round.decision,
    rationale: round.rationale,
    revision: round.revision,
  };
}
