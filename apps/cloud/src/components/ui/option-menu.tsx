"use client";

import { Command } from "cmdk";
import { Check } from "lucide-react";
import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";

export interface MenuOption {
  value: string;
  label: string;
  icon?: ReactNode;
  group?: string;
  disabled?: boolean;
}

const searchThreshold = 8;
const numberedOptions = 9;

function itemValue(option: MenuOption): string {
  return `${option.group ?? ""} ${option.label} ${option.value}`.trim();
}

export function numberable(options: readonly { label: string }[]): boolean {
  return !options.some((option) => /^\d/u.test(option.label));
}

export function chooseNumberedOption(event: KeyboardEvent<HTMLElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (!/^[1-9]$/u.test(event.key)) return;
  if (event.target instanceof HTMLInputElement && event.target.value) return;
  const option = event.currentTarget
    .querySelectorAll<HTMLElement>("[cmdk-item]:not([aria-disabled=true])")
    .item(Number(event.key) - 1);
  if (!option) return;
  event.preventDefault();
  option.click();
}

export function OptionNumber({ index }: { index: number }) {
  if (index < 0 || index >= numberedOptions) return null;
  return (
    <kbd className="cloud-menu-number" aria-hidden="true">
      {index + 1}
    </kbd>
  );
}

export function OptionMenu({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: readonly MenuOption[];
  value?: string;
  onSelect: (value: string) => void;
}): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const searchable = options.length >= searchThreshold;
  const groups = [...new Set(options.map((option) => option.group ?? ""))];
  const grouped = groups.map((name) => ({
    name,
    options: options.filter((option) => (option.group ?? "") === name),
  }));
  const selected = options.find((option) => option.value === value);
  const numbered = numberable(options);
  const order = grouped
    .flatMap((group) => group.options)
    .filter((option) => !option.disabled);
  useEffect(() => {
    if (!searchable) root.current?.focus();
  }, [searchable]);
  return (
    <Command
      ref={root}
      label={label}
      loop
      defaultValue={selected && itemValue(selected)}
      onKeyDown={numbered ? chooseNumberedOption : undefined}
    >
      {searchable && (
        <Command.Input
          className="cloud-menu-search"
          placeholder={`${label}…`}
          autoFocus
        />
      )}
      <Command.List className="cloud-menu-list">
        <Command.Empty className="cloud-menu-empty">No matches</Command.Empty>
        {grouped.map((group) => (
          <Command.Group key={group.name} heading={group.name || undefined}>
            {group.options.map((option) => (
              <Command.Item
                key={option.value}
                value={itemValue(option)}
                disabled={option.disabled}
                onSelect={() => onSelect(option.value)}
              >
                {option.icon}
                <span className="cloud-menu-label">{option.label}</span>
                {option === selected && <Check size={14} aria-hidden="true" />}
                {numbered && <OptionNumber index={order.indexOf(option)} />}
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command>
  );
}
