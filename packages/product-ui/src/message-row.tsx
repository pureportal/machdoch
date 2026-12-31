import type { CSSProperties, ReactElement, ReactNode } from "react";
import "./message-row.css";

export type MessageRowTone = "hint" | "error" | "success" | "warning";

export function MessageRow({
  id,
  tone = "error",
  lines = 1,
  fill = false,
  className,
  children,
}: {
  id?: string | undefined;
  tone?: MessageRowTone;
  lines?: number;
  fill?: boolean;
  className?: string | undefined;
  children?: ReactNode;
}): ReactElement {
  return (
    <div
      id={id}
      role={tone === "error" ? "alert" : "status"}
      className={className ? `m-message-row ${className}` : "m-message-row"}
      data-tone={tone}
      data-fill={fill || undefined}
      style={{ "--m-message-lines": lines } as CSSProperties}
    >
      {children}
    </div>
  );
}
