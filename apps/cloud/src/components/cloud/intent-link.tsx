"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";

const intentDelayMs = 60;

export function IntentLink({
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  ...props
}: Omit<ComponentProps<typeof Link>, "prefetch">) {
  const [intended, setIntended] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIntended(true), intentDelayMs);
  };
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return (
    <Link
      {...props}
      prefetch={intended}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        start();
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        cancel();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        start();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        cancel();
      }}
    />
  );
}
