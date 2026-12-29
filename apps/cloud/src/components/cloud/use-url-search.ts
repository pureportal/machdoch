import { useEffect, useRef, useState } from "react";

const typingPauseMs = 250;

export function useUrlSearch(
  query: string,
  navigate: (query: string) => void,
): [string, (value: string) => void] {
  const [text, setText] = useState(query);
  const requested = useRef(query);
  const latestNavigate = useRef(navigate);
  latestNavigate.current = navigate;
  useEffect(() => {
    if (query === requested.current) return;
    requested.current = query;
    setText(query);
  }, [query]);
  useEffect(() => {
    const next = text.trim();
    if (next === requested.current) return;
    const timer = setTimeout(() => {
      requested.current = next;
      latestNavigate.current(next);
    }, typingPauseMs);
    return () => clearTimeout(timer);
  }, [text]);
  return [text, setText];
}
