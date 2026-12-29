"use client";

import { Popover } from "radix-ui";
import { useState, type ReactElement } from "react";
import { OptionMenu, type MenuOption } from "@/components/ui/option-menu";

export type PropertyOption = MenuOption;

export function PropertyMenu({
  label,
  options,
  value,
  onSelect,
  children,
  align = "start",
}: {
  label: string;
  options: PropertyOption[];
  value?: string;
  onSelect: (value: string) => void;
  children: ReactElement;
  align?: "start" | "end" | "center";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="cloud-menu"
          align={align}
          sideOffset={4}
          collisionPadding={12}
          onClick={(event) => event.stopPropagation()}
        >
          <OptionMenu
            label={label}
            options={options}
            value={value}
            onSelect={(next) => {
              setOpen(false);
              if (next !== value) onSelect(next);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
