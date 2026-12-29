import { History } from "lucide-react";
import type { JSX, ReactNode } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";

export const OriginalPromptToggle = ({
  expanded,
  panelId,
  onToggle,
}: {
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
}): JSX.Element => (
  <Button
    type="button"
    variant="ghost"
    size="icon"
    aria-label={expanded ? "Hide original prompt" : "View original prompt"}
    aria-expanded={expanded}
    aria-controls={panelId}
    onClick={(event) => {
      event.stopPropagation();
      onToggle();
    }}
    className="app-message-original-prompt-button absolute top-2.5 right-2.5 h-7 w-7 rounded-full border border-emerald-500/25 bg-slate-950/55 text-emerald-100 hover:bg-slate-900 hover:text-white pointer-coarse:top-0.5 pointer-coarse:right-0.5"
  >
    <History className="h-3.5 w-3.5" />
  </Button>
);

export const OriginalPromptPanel = ({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}): JSX.Element => (
  <div
    id={id}
    className="app-original-prompt-panel max-w-[90%] min-w-0 rounded-2xl border border-emerald-500/20 bg-slate-950/80 px-4 py-3 text-sm leading-6 text-slate-300 shadow-lg shadow-slate-950/20 wrap-break-word"
  >
    <div className="mb-2 text-[11px] font-medium text-emerald-200/80">
      Original prompt
    </div>
    {children}
  </div>
);
