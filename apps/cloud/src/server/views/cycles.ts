import type { CloudCycle, IssueSnapshot } from "../../lib/cloud-contract";
import type { CycleDetail } from "../../lib/cloud-cycle-contract";
import { entityLinks } from "../pureportal/entities";

export function cycleView(origin: string, cycle: CloudCycle) {
  return {
    id: cycle.id,
    ...entityLinks(origin, "cycle", cycle.id),
    title: cycle.name,
    createdAt: cycle.createdAt,
    updatedAt: cycle.updatedAt,
    teamId: cycle.teamId,
    startsOn: cycle.startsOn,
    endsOn: cycle.endsOn,
    timeZone: cycle.timezone,
    capacity: cycle.capacity,
    status: cycle.status,
    revision: cycle.revision,
  };
}

function cycleIssueView(issue: IssueSnapshot) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    state: issue.state,
    estimatePoints: issue.estimatePoints,
  };
}

export function cycleDetailView(origin: string, detail: CycleDetail) {
  return {
    ...cycleView(origin, detail.cycle),
    issues: detail.issues.map(cycleIssueView),
    commitment: detail.commitment.map(cycleIssueView),
    totals: detail.totals,
    committedTotals: detail.committedTotals,
    carriedIssueIds: detail.carriedIssueIds,
  };
}
