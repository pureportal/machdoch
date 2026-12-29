export type ShortcutGroup = "General" | "Go to" | "Lists" | "This page";

export interface Shortcut {
  keys: readonly string[];
  label: string;
  group: ShortcutGroup;
  display?: string;
  whileTyping?: boolean;
  repeat?: boolean;
  available?: () => boolean;
  run: (event: KeyboardEvent) => boolean | void;
}

type KeyPress = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>;

const modifierKeys = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);
const keySymbols: Record<string, string> = {
  arrowdown: "↓",
  arrowup: "↑",
  enter: "↵",
  escape: "Esc",
};

export function shortcutStep(press: KeyPress): string | null {
  if (press.altKey || modifierKeys.has(press.key)) return null;
  const key = press.key.toLowerCase();
  const shifted = press.shiftKey && /^(?:[a-z]|enter)$/u.test(key);
  return `${press.metaKey || press.ctrlKey ? "mod+" : ""}${shifted ? "shift+" : ""}${key}`;
}

export function matchingShortcuts(
  shortcuts: readonly Shortcut[],
  sequence: string,
  typing: boolean,
): Shortcut[] {
  return shortcuts.filter(
    (shortcut) =>
      (!typing || shortcut.whileTyping) && shortcut.keys.includes(sequence),
  );
}

export function startsSequence(
  shortcuts: readonly Shortcut[],
  step: string,
): boolean {
  return shortcuts.some((shortcut) =>
    shortcut.keys.some((keys) => keys.startsWith(`${step} `)),
  );
}

export function shortcutKeyLabels(keys: string): string[] {
  return keys.split(/[ +]/u).map((key) => {
    if (key === "shift") return "⇧";
    return keySymbols[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  });
}
