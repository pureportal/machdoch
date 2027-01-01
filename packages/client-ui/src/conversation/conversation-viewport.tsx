import type { JSX, ReactNode } from "react";
import { ScrollArea } from "@machdoch/media-studio/tauri/ui/components/ui/scroll-area.js";
import { ScrollToNewestButton, ScrollToTopButton } from "./scroll-buttons";

export interface ConversationViewportProps {
  showScrollToTopButton: boolean;
  onScrollToTop: () => void;
  showScrollToNewestButton: boolean;
  onScrollToNewest: () => void;
  children: ReactNode;
}

export const ConversationViewport = ({
  showScrollToTopButton,
  onScrollToTop,
  showScrollToNewestButton,
  onScrollToNewest,
  children,
}: ConversationViewportProps): JSX.Element => (
  <div
    data-find-scope="conversation"
    data-at-newest={!showScrollToNewestButton}
    className="app-conversation-viewport relative min-h-0 min-w-0 flex-1 overflow-hidden"
  >
    <ScrollArea className="h-full min-w-0" type="always">
      {children}
    </ScrollArea>
    {showScrollToTopButton ? (
      <ScrollToTopButton
        onClick={onScrollToTop}
        className="top-4 right-4 max-md:hidden [@media(max-height:500px)]:hidden"
      />
    ) : null}
    {showScrollToNewestButton ? (
      <ScrollToNewestButton
        onClick={onScrollToNewest}
        className="right-4 bottom-12"
      />
    ) : null}
  </div>
);
