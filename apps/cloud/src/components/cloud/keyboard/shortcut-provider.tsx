"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  matchingShortcuts,
  shortcutStep,
  startsSequence,
  type Shortcut,
} from "@/lib/shortcuts";
import { isTyping, overlayOpen } from "./page-focus";

const sequenceTimeoutMs = 2000;

type Layer = "shell" | "page";
type Registration = RefObject<Shortcut[]>;

interface ShortcutRegistry {
  register: (shortcuts: Registration, layer: Layer) => () => void;
  list: () => Shortcut[];
  pendingStep: string | null;
}

const ShortcutContext = createContext<ShortcutRegistry | null>(null);

export function useShortcutRegistry(): ShortcutRegistry {
  const registry = useContext(ShortcutContext);
  if (!registry) throw new Error("Shortcuts are unavailable.");
  return registry;
}

export function useShortcuts(
  shortcuts: Shortcut[],
  layer: Layer = "page",
): void {
  const { register } = useShortcutRegistry();
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => register(latest, layer), [register, layer]);
}

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const registrations = useRef<Record<Layer, Registration[]>>({
    shell: [],
    page: [],
  });
  const [pendingStep, setPendingStep] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const register = useCallback<ShortcutRegistry["register"]>(
    (shortcuts, layer) => {
      registrations.current[layer].unshift(shortcuts);
      return () => {
        registrations.current[layer] = registrations.current[layer].filter(
          (entry) => entry !== shortcuts,
        );
      };
    },
    [],
  );
  const list = useCallback(
    () =>
      [...registrations.current.page, ...registrations.current.shell].flatMap(
        (entry) => entry.current,
      ),
    [],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = (step: string | null) => {
      clearTimeout(timer);
      pending.current = step;
      setPendingStep(step);
      if (step) timer = setTimeout(() => wait(null), sequenceTimeoutMs);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const step = shortcutStep(event);
      if (!step) return;
      const shortcuts = list();
      const blocked = isTyping(event.target) || overlayOpen();
      const previous = pending.current;
      if (previous) wait(null);
      const handled = matchingShortcuts(
        shortcuts,
        previous ? `${previous} ${step}` : step,
        blocked,
      ).some(
        (shortcut) =>
          (event.repeat && !shortcut.repeat) || shortcut.run(event) !== false,
      );
      if (handled) event.preventDefault();
      else if (!previous && !blocked && startsSequence(shortcuts, step))
        wait(step);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [list]);
  const value = useMemo(
    () => ({ register, list, pendingStep }),
    [register, list, pendingStep],
  );
  return (
    <ShortcutContext.Provider value={value}>
      {children}
    </ShortcutContext.Provider>
  );
}
