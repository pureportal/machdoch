"use client";

import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;

export function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn("cloud-view-tabs", className)}
      data-number-tabs=""
      {...props}
    />
  );
}

export const TabsTrigger = TabsPrimitive.Trigger;

export function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn(
        "min-w-0 pt-4 outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=inactive]:hidden",
        className,
      )}
      {...props}
    />
  );
}
