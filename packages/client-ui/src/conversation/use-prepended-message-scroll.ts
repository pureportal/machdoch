import { useLayoutEffect, useRef, type RefObject } from "react";

export const usePrependedMessageScroll = (
  feedRef: RefObject<HTMLElement | null>,
  leadingMessageId: string | undefined,
): void => {
  const previousLeadingMessageIdRef = useRef(leadingMessageId);

  useLayoutEffect(() => {
    const previousId = previousLeadingMessageIdRef.current;
    previousLeadingMessageIdRef.current = leadingMessageId;
    if (!previousId || !leadingMessageId || previousId === leadingMessageId)
      return;
    const feed = feedRef.current;
    const viewport = feed?.closest<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    const findMessage = (id: string): Element | null =>
      feed?.querySelector(`[data-message-id="${CSS.escape(id)}"]`) ?? null;
    const previous = findMessage(previousId);
    const leading = findMessage(leadingMessageId);
    if (!viewport || !previous || !leading) return;
    viewport.scrollTop +=
      previous.getBoundingClientRect().top -
      leading.getBoundingClientRect().top;
  }, [feedRef, leadingMessageId]);
};
