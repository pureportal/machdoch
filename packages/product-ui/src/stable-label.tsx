import type { ReactElement } from "react";
import "./stable-label.css";

export function StableLabel({
  children,
  options,
  className,
}: {
  children: string;
  options: readonly string[];
  className?: string | undefined;
}): ReactElement {
  return (
    <span
      className={className ? `m-stable-label ${className}` : "m-stable-label"}
    >
      <span>{children}</span>
      {options
        .filter((option) => option !== children)
        .map((option) => (
          <span key={option} aria-hidden="true" data-label={option} />
        ))}
    </span>
  );
}

export function BusyLabel({
  busy,
  busyLabel,
  children,
}: {
  busy: boolean;
  busyLabel: string;
  children: string;
}): ReactElement {
  return (
    <StableLabel options={[children, busyLabel]}>
      {busy ? busyLabel : children}
    </StableLabel>
  );
}
