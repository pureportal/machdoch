import { AudioLines, Save, Square, Volume2 } from "lucide-react";
import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";

export interface MessageSpeechActionsProps {
  playbackSupported: boolean;
  speaking: boolean;
  disabled?: boolean;
  onSpeak: () => void;
  onStopSpeaking: () => void;
  onOpenInStudio?: (() => void) | undefined;
  onSave?: (() => void) | undefined;
}

export const MessageSpeechActions = ({
  playbackSupported,
  speaking,
  disabled = false,
  onSpeak,
  onStopSpeaking,
  onOpenInStudio,
  onSave,
}: MessageSpeechActionsProps): JSX.Element => (
  <div
    role="group"
    aria-label="Speech actions"
    className="app-message-speech-actions flex shrink-0 items-center gap-1"
  >
    {playbackSupported ? (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={speaking ? "Stop reading aloud" : "Read response aloud"}
        disabled={disabled}
        onClick={speaking ? onStopSpeaking : onSpeak}
        className={cn(
          "app-message-voice-button h-7 w-7 rounded-full border border-slate-800 bg-slate-950/70 text-slate-300 hover:bg-slate-900 hover:text-slate-100 pointer-coarse:border-transparent pointer-coarse:bg-transparent",
          speaking &&
            "border-rose-500/30 text-rose-200 hover:text-rose-100 pointer-coarse:border-rose-500/30",
        )}
      >
        {speaking ? (
          <Square className="size-3.5" />
        ) : (
          <Volume2 className="size-3.5 text-sky-300 pointer-coarse:size-4" />
        )}
      </Button>
    ) : null}
    {onOpenInStudio ? (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Open in Text to Speech"
        className="h-7 w-7"
        onClick={onOpenInStudio}
      >
        <AudioLines className="size-3.5" />
      </Button>
    ) : null}
    {onSave ? (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Save speech in Text to Speech"
        className="h-7 w-7"
        onClick={onSave}
      >
        <Save className="size-3.5" />
      </Button>
    ) : null}
  </div>
);
