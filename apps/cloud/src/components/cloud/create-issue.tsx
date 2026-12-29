"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { NewIssueContext } from "./issue-create-dialog";
import { useShortcuts } from "./keyboard/shortcut-provider";
import { useNewIssue } from "./new-issue";

export function CreateIssue({
  shortcut = false,
  compactLabel,
  ...context
}: NewIssueContext & { shortcut?: boolean; compactLabel?: string }) {
  const newIssue = useNewIssue();
  const open = () => newIssue?.(context);
  useShortcuts(
    shortcut && newIssue
      ? [{ keys: ["c"], label: "New issue", group: "General", run: open }]
      : [],
  );
  if (!newIssue) return null;
  if (compactLabel)
    return (
      <button
        type="button"
        className="cloud-icon-button"
        aria-label={compactLabel}
        data-create=""
        onClick={open}
      >
        <Plus size={14} />
      </button>
    );
  return (
    <Button data-create="" onClick={open} aria-keyshortcuts="C">
      <Plus />
      New issue
    </Button>
  );
}
