"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import type { ReactElement } from "react";
import { cn } from "@/lib/utils";
import { FormMessage } from "./form-message";
import { Button } from "./ui/button";

export function LoadPanel({
  label,
  error,
  onRetry,
  className,
}: {
  label: string;
  error: string | null;
  onRetry: () => void;
  className?: string;
}): ReactElement {
  if (!error) return <LoadingState label={label} className={className} />;
  return (
    <div
      className={cn(
        "grid min-h-48 place-content-center justify-items-center gap-3 p-8 text-center",
        className,
      )}
    >
      <FormMessage>{error}</FormMessage>
      <Button type="button" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
