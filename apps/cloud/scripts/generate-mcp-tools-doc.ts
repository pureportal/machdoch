import { readFile, writeFile } from "node:fs/promises";
import type { ToolSnapshot } from "@pureportal/catalog";

const root = new URL("../../../", import.meta.url);
const snapshot = JSON.parse(
  await readFile(new URL("openapi/machdoch-cloud.tools.json", root), "utf8"),
) as ToolSnapshot;

function firstSentence(description: string): string {
  const sentence =
    /^.*?\.(?=\s|$)/s.exec(description)?.[0] ?? description.split("\n")[0]!;
  return sentence.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function access(tool: ToolSnapshot["tools"][number]): string {
  if (tool.annotations?.readOnlyHint) return "Read";
  if (tool.annotations?.destructiveHint) return "Write, destructive";
  return "Write";
}

const lines = [
  "# machdoch.cloud MCP tools",
  "",
  "Generated from `openapi/machdoch-cloud.tools.json` by `pnpm --filter @machdoch/cloud docs:mcp`. The list shows what a client with `mcp:read` and `mcp:write` sees.",
  "",
  "## Tools",
  "",
  "| Tool | Title | Access | Description |",
  "| --- | --- | --- | --- |",
  ...snapshot.tools.map(
    (tool) =>
      `| \`${tool.name}\` | ${tool.title ?? ""} | ${access(tool)} | ${firstSentence(tool.description ?? "")} |`,
  ),
  "",
  "## Events",
  "",
  "| Event | Description |",
  "| --- | --- |",
  ...snapshot.events.map(
    (event) => `| \`${event.type}\` | ${firstSentence(event.description)} |`,
  ),
  "",
];

await writeFile(
  new URL("docs/machdoch-cloud/mcp-tools.md", root),
  lines.join("\n"),
);
