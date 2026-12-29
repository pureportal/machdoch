import { useRef, useState } from "react";
import { useToast } from "./toast";

export function useAutosave<Value>(
  initial: Value,
  save: (value: Value) => Promise<unknown>,
): [Value, (value: Value) => void] {
  const toast = useToast();
  const [value, setValue] = useState(initial);
  const saved = useRef(initial);
  const queue = useRef(Promise.resolve());
  const change = (next: Value) => {
    setValue(next);
    queue.current = queue.current
      .then(() => save(next))
      .then(() => {
        saved.current = next;
      })
      .catch((reason: Error) => {
        setValue(saved.current);
        toast(reason.message, "error");
      });
  };
  return [value, change];
}
