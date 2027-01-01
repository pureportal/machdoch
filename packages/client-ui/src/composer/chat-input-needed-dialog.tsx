import { Bookmark, Check, CornerDownRight } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type JSX } from "react";
import type { ChatInputNeededPlaceholder } from "./chat-input-needed-placeholders";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { Textarea } from "@machdoch/media-studio/tauri/ui/components/ui/textarea.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { StableLabel } from "@machdoch/product-ui/stable-label";
import {
  SUBMIT_SHORTCUT_ACTION_PROPS,
  SubmitShortcut,
} from "@machdoch/media-studio/tauri/ui/components/ui/submit-shortcut.js";

interface ChatInputNeededDialogProps {
  placeholders: readonly ChatInputNeededPlaceholder[];
  onCancel: () => void;
  onComplete: (valuesByLookupKey: Record<string, string>) => void;
  onCompleteAndRemember?: (valuesByLookupKey: Record<string, string>) => void;
}

const getInitialPlaceholderValue = (
  placeholder: ChatInputNeededPlaceholder | undefined,
): string => {
  if (!placeholder) {
    return "";
  }

  if (placeholder.defaultValue) {
    return placeholder.defaultValue;
  }

  if (!placeholder.optional && placeholder.options?.[0]) {
    return placeholder.options[0];
  }

  return "";
};

export const ChatInputNeededDialog = ({
  placeholders,
  onCancel,
  onComplete,
  onCompleteAndRemember,
}: ChatInputNeededDialogProps): JSX.Element | null => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [valuesByLookupKey, setValuesByLookupKey] = useState<
    Record<string, string>
  >({});
  const [value, setValue] = useState(() =>
    getInitialPlaceholderValue(placeholders[0]),
  );
  const inputRef = useRef<HTMLTextAreaElement | HTMLSelectElement | null>(null);
  const inputId = useId();
  const placeholder = placeholders[currentIndex];

  if (!placeholder) {
    return null;
  }

  const normalizedValue = value.trim();
  const isLastRequest = currentIndex >= placeholders.length - 1;
  const canSubmit = placeholder.optional || Boolean(normalizedValue);

  const submitValue = (remember: boolean): void => {
    if (!canSubmit) {
      return;
    }

    const nextValuesByLookupKey = {
      ...valuesByLookupKey,
      [placeholder.lookupKey]: normalizedValue,
    };
    const nextPlaceholder = placeholders[currentIndex + 1];

    if (!nextPlaceholder) {
      if (remember && onCompleteAndRemember) {
        onCompleteAndRemember(nextValuesByLookupKey);
      } else {
        onComplete(nextValuesByLookupKey);
      }
      return;
    }

    setValuesByLookupKey(nextValuesByLookupKey);
    setCurrentIndex(currentIndex + 1);
    setValue(getInitialPlaceholderValue(nextPlaceholder));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <DialogContent
        className="w-[min(520px,calc(100vw-28px))] max-w-none rounded-xl border-slate-700/80 bg-slate-950 p-0 text-slate-100 shadow-[0_24px_80px_rgba(2,6,23,0.65)] sm:max-w-none"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogHeader className="border-b border-slate-800 px-5 py-4 pr-12">
          <div className="flex min-w-0 items-center justify-between gap-4">
            <div className="min-w-0">
              <DialogTitle className="text-base font-semibold text-white">
                Input Needed
              </DialogTitle>
              <DialogDescription className="sr-only">
                Enter the missing value before submitting the chat message.
              </DialogDescription>
            </div>
            <span className="shrink-0 rounded-full border border-sky-400/25 bg-sky-400/10 px-2.5 py-1 text-xs font-semibold text-sky-100">
              {currentIndex + 1} / {placeholders.length}
            </span>
          </div>
        </DialogHeader>

        <SubmitShortcut asChild>
          <form
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              submitValue(false);
            }}
            className="grid gap-4 p-5"
          >
            <div
              className={cn(
                "grid content-start gap-2",
                placeholders.some(({ options }) => !options) && "min-h-36",
              )}
            >
              <div className="flex min-h-5 min-w-0 items-center justify-between gap-3">
                <label
                  htmlFor={inputId}
                  className="min-w-0 truncate text-sm font-semibold text-slate-50"
                >
                  {placeholder.key}
                </label>
                {placeholder.occurrenceCount > 1 ? (
                  <span className="shrink-0 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                    {placeholder.occurrenceCount} uses
                  </span>
                ) : null}
                {placeholder.optional ? (
                  <span className="shrink-0 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                    optional
                  </span>
                ) : null}
              </div>
              {placeholder.options ? (
                <select
                  id={inputId}
                  ref={(node) => {
                    inputRef.current = node;
                  }}
                  aria-label={`Value for ${placeholder.key}`}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  className="h-10 w-full rounded-md border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100 outline-none focus-visible:border-sky-500/70 focus-visible:ring-1 focus-visible:ring-sky-500/40"
                >
                  {placeholder.optional ? (
                    <option value="">No value</option>
                  ) : null}
                  {placeholder.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <Textarea
                  id={inputId}
                  ref={(node) => {
                    inputRef.current = node;
                  }}
                  aria-label={`Value for ${placeholder.key}`}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={`Enter ${placeholder.key}`}
                  className="min-h-28 resize-y border-slate-700 bg-slate-900 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:ring-sky-500/40"
                />
              )}
            </div>

            <DialogFooter className="sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCancel}
                className="text-slate-400 hover:bg-slate-900 hover:text-white"
              >
                Cancel
              </Button>
              {onCompleteAndRemember ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canSubmit}
                  onClick={() => submitValue(true)}
                  className={cn(
                    "border-slate-700 bg-transparent text-slate-200 hover:bg-slate-900 hover:text-white",
                    !isLastRequest && "invisible",
                  )}
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  Send & Remember
                </Button>
              ) : null}
              <Button
                type="submit"
                size="sm"
                disabled={!canSubmit}
                {...SUBMIT_SHORTCUT_ACTION_PROPS}
                className="bg-sky-600 text-white hover:bg-sky-700 disabled:bg-slate-800 disabled:text-slate-500"
              >
                {isLastRequest ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <CornerDownRight className="h-3.5 w-3.5" />
                )}
                <StableLabel options={["Send", "Next"]}>
                  {isLastRequest ? "Send" : "Next"}
                </StableLabel>
              </Button>
            </DialogFooter>
          </form>
        </SubmitShortcut>
      </DialogContent>
    </Dialog>
  );
};
