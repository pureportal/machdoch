import type * as React from "react";
import { Label } from "./ui/label";

export function fieldMessageId(htmlFor: string): string {
  return `${htmlFor}-message`;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint === undefined && error === undefined ? null : (
        <p
          id={fieldMessageId(htmlFor)}
          className="fleet-field-message"
          data-error={error ? "" : undefined}
          aria-live="polite"
        >
          {error || hint}
        </p>
      )}
    </div>
  );
}
