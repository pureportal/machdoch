"use client";

import { useEffect, useState } from "react";
import { formatAge } from "@/lib/format";

export function RelativeTime({
  value,
  compact = false,
  prefix = "",
}: {
  value: string;
  compact?: boolean;
  prefix?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const age = formatAge(value, now);
  return (
    <time
      dateTime={value}
      title={new Date(value).toUTCString()}
      suppressHydrationWarning
    >
      {`${prefix}${compact ? age.replace(" ago", "") : age}`}
    </time>
  );
}
