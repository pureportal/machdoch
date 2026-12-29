import { describe, expect, it } from "vitest";
import {
  matchingShortcuts,
  shortcutKeyLabels,
  shortcutStep,
  startsSequence,
  type Shortcut,
} from "./shortcuts";

const press = (key: string, modifiers: Partial<KeyboardEvent> = {}) =>
  shortcutStep({
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  });

const shortcut = (keys: string[], whileTyping = false): Shortcut => ({
  keys,
  label: keys.join(),
  group: "General",
  whileTyping,
  run: () => undefined,
});

describe("shortcuts", () => {
  it("treats Control and Command as the same modifier", () => {
    expect(press("k", { metaKey: true })).toBe("mod+k");
    expect(press("K", { ctrlKey: true })).toBe("mod+k");
  });

  it("keeps Shift for letters and drops it for characters that need it", () => {
    expect(press("X", { shiftKey: true })).toBe("shift+x");
    expect(press("?", { shiftKey: true })).toBe("?");
    expect(press("/", { shiftKey: true })).toBe("/");
  });

  it("ignores Alt combinations and lone modifiers", () => {
    expect(press("@", { altKey: true, ctrlKey: true })).toBeNull();
    expect(press("Shift", { shiftKey: true })).toBeNull();
  });

  it("only offers typing-safe shortcuts while the user types", () => {
    const list = [shortcut(["mod+k"], true), shortcut(["c"])];
    expect(matchingShortcuts(list, "c", true)).toEqual([]);
    expect(matchingShortcuts(list, "c", false)).toEqual([list[1]]);
    expect(matchingShortcuts(list, "mod+k", true)).toEqual([list[0]]);
  });

  it("recognizes the first key of a sequence", () => {
    const list = [shortcut(["g i"])];
    expect(startsSequence(list, "g")).toBe(true);
    expect(startsSequence(list, "i")).toBe(false);
  });

  it("labels every key", () => {
    expect(shortcutKeyLabels("mod+k")).toEqual(["mod", "K"]);
    expect(shortcutKeyLabels("g i")).toEqual(["G", "I"]);
    expect(shortcutKeyLabels("shift+x")).toEqual(["⇧", "X"]);
  });
});
