import { Play, RotateCcw } from "lucide-react";
import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";

export const MessageRecoveryActions = ({
  disabled = false,
  onRetry,
  onContinue,
}: {
  disabled?: boolean;
  onRetry: () => void;
  onContinue?: (() => void) | undefined;
}): JSX.Element => (
  <div className="app-message-actions flex max-w-[90%] min-w-0 flex-wrap items-center gap-2">
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={onRetry}
      className="h-7 rounded-full border-amber-500/30 bg-amber-500/10 px-2.5 text-xs text-amber-100 hover:bg-amber-500/15 hover:text-white"
    >
      <RotateCcw className="size-3" />
      Retry
    </Button>
    {onContinue ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={onContinue}
        className="h-7 rounded-full border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs text-emerald-100 hover:bg-emerald-500/15 hover:text-white"
      >
        <Play className="size-3" />
        Continue
      </Button>
    ) : null}
  </div>
);
