import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getConversationMessageNavigationState,
  getNavigableConversationMessages,
  getVisibleConversationMessageId,
  type ConversationMessageNavigationState,
  type ConversationNavigationMessage,
} from "./message-navigation";

const HIGHLIGHT_DURATION_MS = 1_800;
const SCROLL_EDGE_EPSILON_PX = 8;

export interface MessageNavigation<T extends ConversationNavigationMessage> {
  state: ConversationMessageNavigationState<T>;
  selectedMessageId: string | null;
  highlightedMessageId: string | null;
  navigateToMessage: (message: T | null) => void;
  registerMessageElement: (
    messageId: string,
    element: HTMLDivElement | null,
  ) => void;
}

export const useMessageNavigation = <T extends ConversationNavigationMessage>({
  messages,
  renderedMessageCount,
  onBeforeNavigate,
}: {
  messages: readonly T[];
  renderedMessageCount: number;
  onBeforeNavigate?: (message: T) => void;
}): MessageNavigation<T> => {
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(
    null,
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null);
  const messageElementsRef = useRef(new Map<string, HTMLDivElement>());
  const navigableMessageIds = useMemo(
    () => getNavigableConversationMessages(messages).map(({ id }) => id),
    [messages],
  );
  const state = useMemo(
    () => getConversationMessageNavigationState(messages, selectedMessageId),
    [messages, selectedMessageId],
  );

  const registerMessageElement = useCallback(
    (messageId: string, element: HTMLDivElement | null): void => {
      if (element) messageElementsRef.current.set(messageId, element);
      else messageElementsRef.current.delete(messageId);
    },
    [],
  );

  const navigateToMessage = useCallback(
    (message: T | null): void => {
      if (!message) return;
      onBeforeNavigate?.(message);
      setSelectedMessageId(message.id);
      setHighlightedMessageId(message.id);
      setScrollTargetId(message.id);
    },
    [onBeforeNavigate],
  );

  useEffect(() => {
    if (!selectedMessageId || navigableMessageIds.includes(selectedMessageId))
      return;
    setSelectedMessageId(null);
    setHighlightedMessageId(null);
    setScrollTargetId(null);
  }, [navigableMessageIds, selectedMessageId]);

  useEffect(() => {
    if (!highlightedMessageId) return;
    const timeoutId = window.setTimeout(
      () => setHighlightedMessageId(null),
      HIGHLIGHT_DURATION_MS,
    );
    return () => window.clearTimeout(timeoutId);
  }, [highlightedMessageId]);

  useLayoutEffect(() => {
    if (!scrollTargetId) return;
    const element = messageElementsRef.current.get(scrollTargetId);
    if (!element) return;
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
      inline: "nearest",
    });
    setScrollTargetId(null);
  }, [scrollTargetId, renderedMessageCount, messages]);

  useLayoutEffect(() => {
    const firstElement = messageElementsRef.current.values().next().value;
    const viewport = firstElement?.closest<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    if (!viewport || !firstElement || navigableMessageIds.length === 0) return;

    let animationFrameId: number | null = null;
    let previousScrollTop: number | null = null;
    const updateVisibleMessage = (): void => {
      animationFrameId = null;
      const viewportBounds = viewport.getBoundingClientRect();
      const contentTop =
        viewportBounds.top +
        Number.parseFloat(
          window.getComputedStyle(firstElement).scrollMarginTop,
        );
      const messageBounds = navigableMessageIds.flatMap((id) => {
        const bounds = messageElementsRef.current
          .get(id)
          ?.getBoundingClientRect();
        return bounds ? [{ bottom: bounds.bottom, id, top: bounds.top }] : [];
      });
      const distanceToBottom =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      const scrollingUp =
        previousScrollTop !== null && viewport.scrollTop < previousScrollTop;
      previousScrollTop = viewport.scrollTop;
      const visibleMessageId = getVisibleConversationMessageId(
        messageBounds,
        contentTop,
        viewportBounds.bottom,
        distanceToBottom <= SCROLL_EDGE_EPSILON_PX && !scrollingUp,
      );
      if (visibleMessageId) setSelectedMessageId(visibleMessageId);
    };
    const scheduleUpdate = (): void => {
      animationFrameId ??= window.requestAnimationFrame(updateVisibleMessage);
    };

    viewport.addEventListener("scroll", scheduleUpdate, { passive: true });
    scheduleUpdate();
    return () => {
      viewport.removeEventListener("scroll", scheduleUpdate);
      if (animationFrameId !== null)
        window.cancelAnimationFrame(animationFrameId);
    };
  }, [navigableMessageIds, renderedMessageCount]);

  return {
    state,
    selectedMessageId,
    highlightedMessageId,
    navigateToMessage,
    registerMessageElement,
  };
};
