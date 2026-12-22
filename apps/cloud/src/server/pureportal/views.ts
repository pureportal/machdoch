import { readFile } from "node:fs/promises";
import type { ViewDefinition } from "@pureportal/server";

export const ISSUE_CARD_URI = "ui://machdoch-cloud/issue-card";
export const RUN_PROGRESS_URI = "ui://machdoch-cloud/run-progress";
export const BOARD_URI = "ui://machdoch-cloud/board";

function bundle(name: string): () => Promise<string> {
  const file = new URL(`../../../dist/mcp-views/${name}.html`, import.meta.url);
  return () => readFile(file, "utf8");
}

export const cloudViews: ViewDefinition[] = [
  {
    name: "issue_card",
    uri: ISSUE_CARD_URI,
    title: "Issue",
    description:
      "One issue with its status, priority, due date and latest agent task.",
    html: bundle("issue-card"),
  },
  {
    name: "run_progress",
    uri: RUN_PROGRESS_URI,
    title: "Task progress",
    description:
      "One agent task's stage, latest activity and pull request, updated while it runs.",
    html: bundle("run-progress"),
  },
  {
    name: "board",
    uri: BOARD_URI,
    title: "Board",
    description: "A team's issues in one column per workflow status.",
    html: bundle("board"),
  },
];
