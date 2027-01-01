import { useId, type JSX } from "react";
import { MessageRow } from "@machdoch/product-ui/message-row";
import { Textarea } from "@machdoch/media-studio/tauri/ui/components/ui/textarea.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type { McpServerEditor } from "./use-mcp-server-editor";

export const McpConfigJsonEditor = ({
  editor,
  className,
}: {
  editor: McpServerEditor;
  className?: string;
}): JSX.Element => {
  const errorId = useId();
  const { setup, parsed } = editor;

  return (
    <div className={cn("grid min-h-0 gap-2", className)}>
      <Textarea
        aria-label="MCP configuration JSON"
        aria-invalid={parsed.error ? true : undefined}
        aria-describedby={parsed.error ? errorId : undefined}
        value={setup.draft}
        disabled={setup.loading || setup.saving}
        spellCheck={false}
        onChange={(event) => setup.onDraftChange(event.target.value)}
        className="min-h-[24rem] flex-1 resize-y rounded-lg border-slate-800 bg-slate-950 font-mono text-xs leading-5 text-slate-200"
      />
      <MessageRow id={errorId} lines={2}>
        {parsed.error}
      </MessageRow>
    </div>
  );
};
