import { useRef, type RefObject } from "react";
import { useShortcuts } from "./shortcut-provider";

export function useSelectableList<Item extends { id: string }>(
  items: readonly Item[],
  selectedId: string | null,
  select: (item: Item) => void,
): RefObject<HTMLUListElement | null> {
  const list = useRef<HTMLUListElement>(null);
  const move = (step: 1 | -1) => {
    const index = items.findIndex((item) => item.id === selectedId);
    const next = items[index === -1 ? 0 : index + step];
    if (next) {
      select(next);
      list.current
        ?.querySelector<HTMLElement>(`[data-item="${next.id}"]`)
        ?.focus();
    }
    return items.length > 0;
  };
  const moveInside = (step: 1 | -1) =>
    !!list.current?.contains(document.activeElement) && move(step);
  useShortcuts(
    [
      { key: "j", label: "Next item", run: () => move(1) },
      { key: "k", label: "Previous item", run: () => move(-1) },
      { key: "arrowdown", label: "Next item", run: () => moveInside(1) },
      { key: "arrowup", label: "Previous item", run: () => moveInside(-1) },
    ].map(({ key, label, run }) => ({
      keys: [key],
      label,
      group: "Lists" as const,
      repeat: true,
      run,
    })),
  );
  return list;
}
