"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { SavedView } from "@/lib/cloud-view-contract";
import { useAgentShell } from "../agent/agent-shell";
import { Kbd } from "../keyboard/kbd";
import { useShortcuts } from "../keyboard/shortcut-provider";
import { useIdlePreload } from "../use-idle-preload";
import { rememberPage } from "./recent-pages";

const loadPalette = () =>
  import("./command-palette").then((module) => module.CommandPalette);
const CommandPalette = dynamic(loadPalette, { ssr: false });

export function QuickNavigation({
  workspace,
  views,
  onSignOut,
}: {
  workspace: CloudWorkspace;
  views: SavedView[];
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { pageEntity } = useAgentShell();
  const pathname = usePathname();
  useIdlePreload(loadPalette);
  useEffect(() => {
    if (pageEntity && pathname.endsWith(`/${pageEntity.id}`))
      rememberPage({
        href: pathname,
        kind: pageEntity.kind,
        label: pageEntity.label,
        title: pageEntity.title,
      });
  }, [pageEntity, pathname]);
  useShortcuts(
    [
      {
        keys: ["mod+k"],
        label: "Open command menu",
        group: "General",
        whileTyping: true,
        run: () => setOpen((value) => !value),
      },
    ],
    "shell",
  );
  return (
    <>
      <button
        className="cloud-quick-navigation"
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="Control+k Meta+k"
      >
        <Search size={14} />
        <span className="max-[800px]:sr-only">Search…</span>
        <Kbd keys="mod+k" />
      </button>
      {open && (
        <CommandPalette
          workspace={workspace}
          views={views}
          onClose={() => setOpen(false)}
          onSignOut={onSignOut}
        />
      )}
    </>
  );
}
