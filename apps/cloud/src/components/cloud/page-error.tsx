"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PageError({ retry }: { retry: () => void }) {
  return (
    <div className="cloud-empty" role="alert">
      <TriangleAlert aria-hidden="true" />
      <p>This page could not be loaded.</p>
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}
