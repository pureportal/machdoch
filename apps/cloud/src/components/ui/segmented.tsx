"use client";

import type { KeyboardEvent, ReactNode } from "react";

const arrowSteps: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export function moveRadioSelection<T>(
  event: KeyboardEvent<HTMLElement>,
  options: readonly T[],
  value: T,
  onChange: (value: T) => void,
) {
  const step = arrowSteps[event.key];
  if (!step) return;
  event.preventDefault();
  const index =
    (options.indexOf(value) + step + options.length) % options.length;
  onChange(options[index]!);
  event.currentTarget
    .querySelectorAll<HTMLElement>('[role="radio"]')
    [index]?.focus();
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  layout = "inline",
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T;
  layout?: "inline" | "fill" | "grid";
  onChange: (value: T) => void;
}): React.ReactElement {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="cloud-segmented"
      data-layout={layout}
      onKeyDown={(event) =>
        moveRadioSelection(
          event,
          options.map((option) => option.value),
          value,
          onChange,
        )
      }
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}
