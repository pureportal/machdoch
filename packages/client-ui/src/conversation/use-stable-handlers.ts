import { useRef, useState } from "react";

type AnyHandler = (...args: never[]) => unknown;

export const useStableHandlers = <T extends { [Key in keyof T]: AnyHandler }>(
  handlers: T,
): T => {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [stable] = useState(
    () =>
      Object.fromEntries(
        (Object.keys(handlers) as (keyof T)[]).map((name) => [
          name,
          (...args: never[]) => latest.current[name](...args),
        ]),
      ) as T,
  );
  return stable;
};
