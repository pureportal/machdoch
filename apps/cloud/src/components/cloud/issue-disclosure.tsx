"use client";

import { useState, type ReactNode } from "react";
import { useToast } from "./toast";

export function IssueDisclosure<Data>({
  label,
  load,
  children,
}: {
  label: string;
  load: () => Promise<Data>;
  children: (initial: Data) => ReactNode;
}) {
  const [loaded, setLoaded] = useState<{ initial: Data } | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const toast = useToast();
  async function openLoaded() {
    if (loading) return;
    setLoading(true);
    try {
      setLoaded({ initial: await load() });
      setOpen(true);
    } catch (reason) {
      toast((reason as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }
  return (
    <details
      className="cloud-issue-disclosure"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        aria-busy={loading}
        onClick={(event) => {
          if (loaded) return;
          event.preventDefault();
          void openLoaded();
        }}
      >
        {label}
      </summary>
      {loaded && children(loaded.initial)}
    </details>
  );
}
