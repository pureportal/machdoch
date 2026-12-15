import type {
  CloudIssue,
  CloudIssueSummary,
} from "../../lib/cloud-contract";
import { entityLinks, timestamps } from "../pureportal/entities";

function issueFields(
  origin: string,
  issue: CloudIssueSummary | CloudIssue,
) {
  return {
    id: issue.id,
    ...entityLinks(origin, "issue", issue.id),
    title: issue.title,
    ...timestamps(issue),
    teamId: issue.teamId,
    identifier: issue.identifier,
    statusId: issue.status.id,
    statusName: issue.statusName,
    state: issue.state,
    priority: issue.priority,
    projectId: issue.projectId,
    milestoneId: issue.milestoneId,
    cycleId: issue.cycleId,
    assigneeId: issue.assigneeId,
    aiAssigned: issue.aiAssigned,
    estimate: issue.estimate,
    estimatePoints: issue.estimatePoints,
    dueOn: issue.dueOn,
    archived: issue.archived,
  };
}

export function issueSummaryView(origin: string, issue: CloudIssueSummary) {
  return issueFields(origin, issue);
}

export function issueView(origin: string, issue: CloudIssue) {
  return {
    ...issueFields(origin, issue),
    description: issue.description,
    acceptanceCriteria: issue.acceptanceCriteria,
  };
}
