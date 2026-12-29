import { X } from "lucide-react";
import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";

export interface ConversationAlertProps {
  message: string;
  action?: { label: string; onSelect: () => void } | undefined;
  onDismiss?: (() => void) | undefined;
}

export const ConversationAlert = ({
  message,
  action,
  onDismiss,
}: ConversationAlertProps): JSX.Element => (
  <div
    role="alert"
    className="flex w-fit max-w-xl items-start gap-1 rounded-xl border border-red-500/30 bg-slate-950/95 py-1 pr-1 pl-3 text-sm text-red-300 shadow-lg shadow-slate-950/35 backdrop-blur-xl pointer-coarse:items-center"
  >
    <span className="min-w-0 py-0.5 pr-2">{message}</span>
    {action ? (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={action.onSelect}
        className="shrink-0 rounded-lg text-red-200 hover:bg-slate-800 hover:text-red-100"
      >
        {action.label}
      </Button>
    ) : null}
    {onDismiss ? (
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="shrink-0 rounded-lg text-red-300 hover:bg-slate-800 hover:text-red-200"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    ) : null}
  </div>
);
