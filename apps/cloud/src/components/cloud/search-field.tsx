"use client";

import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Kbd } from "./keyboard/kbd";

export function SearchField({
  label,
  value,
  onChange,
  onKeyDown,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}) {
  return (
    <label className={cn("cloud-search", className)}>
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        aria-keyshortcuts="/"
        placeholder="Search…"
        value={value}
        maxLength={200}
        data-page-search=""
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.key !== "Escape") return;
          event.preventDefault();
          if (value) onChange("");
          else event.currentTarget.blur();
        }}
      />
      <Kbd keys="/" />
    </label>
  );
}
