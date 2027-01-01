import type { ComponentProps, ReactElement } from "react";
import { cn } from "@/lib/utils";

export function FormMessage({
  className,
  ...props
}: ComponentProps<"p">): ReactElement {
  return (
    <p
      role="alert"
      className={cn("fleet-form-message", className)}
      {...props}
    />
  );
}

export function MessageAction({
  className,
  ...props
}: ComponentProps<"button">): ReactElement {
  return (
    <button
      type="button"
      className={cn(
        "cursor-pointer font-medium underline underline-offset-2 disabled:cursor-default disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}
