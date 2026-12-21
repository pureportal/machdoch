import type { IntegrationPreset } from "@pureportal/host/api";

export const THIRD_PARTY_PRESETS: readonly IntegrationPreset[] = [
  {
    id: "linear",
    name: "Linear",
    description: "Issues, projects and team workflows.",
    serverUrl: "https://mcp.linear.app/mcp",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Errors, issues and performance of your projects.",
    serverUrl: "https://mcp.sentry.dev/mcp",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Pages, databases and team knowledge.",
    serverUrl: "https://mcp.notion.com/mcp",
  },
];
