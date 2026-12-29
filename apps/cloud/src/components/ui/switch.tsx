import type { ComponentProps, ReactElement } from "react";

export function Switch({
  checked,
  ...props
}: Omit<ComponentProps<"button">, "type" | "role" | "className"> & {
  checked: boolean;
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="cloud-switch"
      {...props}
    />
  );
}
