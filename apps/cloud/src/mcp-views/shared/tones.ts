import type { IssueCardView } from "../../server/pureportal/view-tools";

type Tone = "accent" | "good" | "warning" | "danger" | undefined;

const ISSUE_TONES: Record<IssueCardView["state"], Tone> = {
  triage: undefined,
  backlog: undefined,
  ready: undefined,
  active: "accent",
  blocked: "danger",
  review: "warning",
  complete: "good",
  canceled: undefined,
};

export function issueTone(state: IssueCardView["state"]): Tone {
  return ISSUE_TONES[state];
}
