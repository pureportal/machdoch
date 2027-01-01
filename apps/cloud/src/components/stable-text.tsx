import type { ReactElement } from "react";
import { cn } from "@/lib/utils";

export function StableText({
  value,
  options,
  className,
}: {
  value: string;
  options: readonly string[];
  className?: string;
}): ReactElement {
  return (
    <span className={cn("fleet-stable-text", className)}>
      {[...new Set([...options, value])].map((option) => (
        <span key={option} aria-hidden={option === value ? undefined : true}>
          {option}
        </span>
      ))}
    </span>
  );
}
