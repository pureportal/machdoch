"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { useIdlePreload } from "../use-idle-preload";
import { useAgentShell } from "./agent-shell";

const loadPanel = () =>
  import("./agent-panel").then((module) => module.AgentPanel);
const AgentPanel = dynamic(loadPanel, {
  ssr: false,
  loading: () => <section className="cloud-agent-panel" aria-busy="true" />,
});

export function isAgentPage(pathname: string): boolean {
  return pathname === "/cloud/chat" || pathname.startsWith("/cloud/chat/");
}

export function AgentPanelHost({ workspace }: { workspace: CloudWorkspace }) {
  const { open } = useAgentShell();
  const pathname = usePathname();
  useIdlePreload(loadPanel);
  return open && !isAgentPage(pathname) ? (
    <AgentPanel workspace={workspace} />
  ) : null;
}
