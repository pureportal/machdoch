import type { PromptDefinition } from "@pureportal/server";

function userMessage(lines: string[]) {
  return [
    {
      role: "user" as const,
      content: { type: "text" as const, text: lines.join("\n\n") },
    },
  ];
}

export const cloudPrompts: PromptDefinition[] = [
  {
    name: "start_issue",
    title: "Start an issue",
    description:
      "Starts an agent task on an issue with the right execution profile.",
    arguments: [
      {
        name: "issue",
        description: "Issue identifier, for example PLAT-12",
        required: true,
      },
    ],
    messages: async ({ issue }) =>
      userMessage([
        `Start an agent task on the machdoch.cloud issue ${issue}.`,
        "1. Read the issue with get_issue and its discussion with list_comments. Tell me if the acceptance criteria are missing or unclear and stop there.",
        "2. Find the execution profiles of the issue's project with list_execution_profiles. Ask me which one to use when there is more than one.",
        "3. Tell me the repository, executor and model of the profile, and after I confirm, start the task with create_run.",
        "4. Report the task's state with get_run.",
      ]),
  },
  {
    name: "triage_inbox",
    title: "Triage my inbox",
    description:
      "Sorts your notifications by what needs you and suggests what to do first.",
    arguments: [],
    messages: async () =>
      userMessage([
        "Triage my machdoch.cloud inbox.",
        "1. List my unread notifications with list_notifications.",
        "2. Group them into needs my answer, needs my review and for information, and read the issues behind the first two groups with get_issue.",
        "3. Suggest what I should do first. Do not change anything.",
      ]),
  },
  {
    name: "review_cycle",
    title: "Review a cycle",
    description:
      "Reports a team's cycle progress, the issues at risk and what to move.",
    arguments: [{ name: "team", description: "Team name", required: true }],
    messages: async ({ team }) =>
      userMessage([
        `Review the current cycle of the machdoch.cloud team "${team}".`,
        "1. Find the team with list_teams and its active cycle with list_cycles, then read the cycle with get_cycle.",
        "2. Report progress against scope, issues that are blocked or unassigned, and issues at risk of missing the cycle.",
        "3. Suggest which issues to move to the next cycle. Do not change anything.",
      ]),
  },
];
