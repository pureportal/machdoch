import { entityLinks } from "../pureportal/entities";

export function issueView<Issue extends { id: string }>(
  origin: string,
  issue: Issue,
) {
  return { ...issue, ...entityLinks(origin, "issue", issue.id) };
}
