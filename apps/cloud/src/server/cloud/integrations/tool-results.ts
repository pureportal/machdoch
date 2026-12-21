import type { CallToolResult } from "@modelcontextprotocol/client";
import type { HostSession } from "@pureportal/host";

export async function completedCall(
  session: HostSession,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const outcome = await session.callTool(name, args);
  if (outcome.kind === "result") return outcome.result;
  const task = await session.waitForTask(outcome.task);
  if (task.status === "completed" && task.result)
    return task.result as CallToolResult;
  return {
    content: [
      {
        type: "text",
        text: task.statusMessage ?? `The task ended as ${task.status}.`,
      },
    ],
    isError: true,
  };
}

export function resultText(result: CallToolResult, limit: number): string {
  const parts = result.content.map((item) =>
    item.type === "text" ? item.text : `[${item.type}]`,
  );
  const text =
    parts.length || result.structuredContent === undefined
      ? parts.join("\n")
      : JSON.stringify(result.structuredContent);
  return text.length > limit ? `${text.slice(0, limit)}… (truncated)` : text;
}
