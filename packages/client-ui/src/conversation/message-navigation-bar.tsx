import { ChevronDown, ChevronUp } from "lucide-react";
import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import type {
  ConversationMessageNavigationState,
  ConversationNavigationMessage,
} from "./message-navigation";

const buttonClassName =
  "h-6 rounded-full px-2 text-xs text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-35";

export const MessageNavigationBar = <T extends ConversationNavigationMessage>({
  state,
  onNavigate,
}: {
  state: ConversationMessageNavigationState<T>;
  onNavigate: (message: T | null) => void;
}): JSX.Element | null => {
  if (state.currentIndex === null) return null;
  const position = state.currentIndex + 1;
  const total = state.messages.length;

  return (
    <nav
      aria-label="Message navigation"
      className="app-message-navigation sticky top-2 z-30 mx-auto -mb-5 flex h-0 items-start"
    >
      <div className="flex items-center gap-0.5 rounded-full border border-slate-700 bg-slate-950/90 p-1 text-xs text-slate-300 shadow-lg shadow-slate-950/35 backdrop-blur-xl pointer-coarse:p-0">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Previous message"
          disabled={!state.previousMessage}
          onClick={() => onNavigate(state.previousMessage)}
          className={buttonClassName}
        >
          <ChevronUp className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Previous</span>
        </Button>
        <span
          role="status"
          aria-live="polite"
          aria-label={`Message ${position} of ${total}`}
          className="min-w-11 px-1 text-center text-xs font-medium tabular-nums text-slate-400"
        >
          {position} / {total}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Next message"
          disabled={!state.nextMessage}
          onClick={() => onNavigate(state.nextMessage)}
          className={buttonClassName}
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </Button>
      </div>
    </nav>
  );
};
