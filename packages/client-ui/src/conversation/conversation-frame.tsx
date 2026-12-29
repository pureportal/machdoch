import { History } from "lucide-react";
import { useRef, type JSX, type ReactNode, type Ref } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import {
  ConversationAlert,
  type ConversationAlertProps,
} from "./conversation-alert";
import { MessageNavigationBar } from "./message-navigation-bar";
import type {
  ConversationMessageNavigationState,
  ConversationNavigationMessage,
} from "./message-navigation";
import { usePrependedMessageScroll } from "./use-prepended-message-scroll";

export interface ConversationFrameProps<
  T extends ConversationNavigationMessage,
> {
  alerts: readonly ConversationAlertProps[];
  navigationState: ConversationMessageNavigationState<T>;
  onNavigate: (message: T | null) => void;
  earlierMessages?:
    | { count?: number; disabled?: boolean; onLoad: () => void }
    | undefined;
  leadingMessageId: string | undefined;
  bottomRef: Ref<HTMLDivElement>;
  children: ReactNode;
}

export const ConversationFrame = <T extends ConversationNavigationMessage>({
  alerts,
  navigationState,
  onNavigate,
  earlierMessages,
  leadingMessageId,
  bottomRef,
  children,
}: ConversationFrameProps<T>): JSX.Element => {
  const feedRef = useRef<HTMLDivElement>(null);
  usePrependedMessageScroll(feedRef, leadingMessageId);

  return (
    <div
      ref={feedRef}
      className="app-conversation-feed mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 px-5 pt-5 pb-2 lg:px-6"
    >
      <div className="sticky top-2 z-40 -mb-5 h-0">
        {alerts.length > 0 ? (
          <div
            className={cn(
              "absolute inset-x-0 grid justify-items-center gap-2",
              navigationState.currentIndex === null
                ? "top-0"
                : "top-10 pointer-coarse:top-14",
            )}
          >
            {alerts.map((alert) => (
              <ConversationAlert key={alert.message} {...alert} />
            ))}
          </div>
        ) : null}
      </div>
      <MessageNavigationBar state={navigationState} onNavigate={onNavigate} />
      {earlierMessages ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={earlierMessages.disabled}
            onClick={earlierMessages.onLoad}
          >
            <History className="h-4 w-4" />
            Load earlier messages
            {earlierMessages.count === undefined
              ? null
              : ` (${earlierMessages.count})`}
          </Button>
        </div>
      ) : null}
      {children}
      <div ref={bottomRef} className="h-2 shrink-0" />
    </div>
  );
};
