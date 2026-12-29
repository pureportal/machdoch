import { useBrowserAppearance } from "@machdoch/product-ui/use-browser-appearance";
import {
  Bookmark,
  CalendarRange,
  CircleDot,
  Command as CommandIcon,
  FileText,
  FolderKanban,
  GitPullRequest,
  Keyboard,
  LogOut,
  Megaphone,
  Moon,
  Plus,
  Settings2,
  Sparkles,
  Sun,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ChatContextKind } from "@/lib/cloud-chat-contract";
import type { CloudIssueSummary, CloudWorkspace } from "@/lib/cloud-contract";
import { savedViewHref, type SavedView } from "@/lib/cloud-view-contract";
import {
  settingsNavigation,
  settingsSections,
} from "@/lib/settings-navigation";
import { useAgentShell } from "../agent/agent-shell";
import { focusContent } from "../keyboard/page-focus";
import { useShortcutRegistry } from "../keyboard/shortcut-provider";
import { goToTargets, navigationFor, sidebarAccess } from "../navigation";
import { useNewIssue } from "../new-issue";
import { useClientDevices } from "../use-client-devices";
import { agentGroup, issueGroup, type PaletteEntry } from "./palette-entry";
import { readRecentPages } from "./recent-pages";

const iconSize = 15;
const recentIcons: Partial<Record<ChatContextKind, LucideIcon>> = {
  issue: CircleDot,
  project: FolderKanban,
  cycle: CalendarRange,
  pull_request: GitPullRequest,
  release: Megaphone,
  loop: Zap,
};

export function usePaletteEntries({
  workspace,
  views,
  issues,
  query,
  close,
  onSignOut,
}: {
  workspace: CloudWorkspace;
  views: SavedView[];
  issues: CloudIssueSummary[];
  query: string;
  close: (action?: () => void) => void;
  onSignOut: () => void;
}): PaletteEntry[] {
  const router = useRouter();
  const agent = useAgentShell();
  const newIssue = useNewIssue();
  const appearance = useBrowserAppearance();
  const devices = useClientDevices(true);
  const { list } = useShortcutRegistry();
  const [recent] = useState(readRecentPages);
  const [shortcuts] = useState(list);
  const access = sidebarAccess(workspace);
  const goToKeys = new Map(
    goToTargets(access).map((target) => [target.href, `g ${target.key}`]),
  );
  const light = appearance.settings.theme === "light";
  const help = shortcuts.find((shortcut) => shortcut.keys.includes("?"));
  const pageShortcuts = shortcuts.filter(
    (shortcut, index) =>
      shortcut.group === "This page" &&
      shortcut.available?.() !== false &&
      shortcuts.findIndex((entry) => entry.label === shortcut.label) === index,
  );
  const teamName = (teamId: string) =>
    workspace.teams.length > 1
      ? workspace.teams.find((team) => team.id === teamId)?.name
      : undefined;
  const go = (href: string) => () => {
    router.push(href);
    close(focusContent);
  };
  const askAgent = {
    icon: <Sparkles size={iconSize} />,
    keys: "mod+j",
    run: () => close(() => agent.openPanel(undefined, query.trim())),
  };
  return [
    ...issues.map((issue) => ({
      value: `issue:${issue.id}`,
      group: issueGroup,
      label: issue.identifier,
      title: issue.title,
      icon: <span className="cloud-state" data-state={issue.state} />,
      run: go(`/cloud/issues/${issue.id}`),
    })),
    ...pageShortcuts.map((shortcut) => ({
      value: `shortcut:${shortcut.label}`,
      group: "This page",
      label: shortcut.label,
      icon: <CommandIcon size={iconSize} />,
      keys: shortcut.keys[0],
      run: () => close(() => void shortcut.run(new KeyboardEvent("keydown"))),
    })),
    ...recent.map((page) => {
      const Icon = recentIcons[page.kind] ?? FileText;
      return {
        value: `recent:${page.href}`,
        group: "Recent",
        label: page.label,
        title: page.title,
        icon: <Icon size={iconSize} />,
        when: "browsing" as const,
        run: go(page.href),
      };
    }),
    ...(newIssue
      ? [
          {
            value: "new-issue",
            group: "Actions",
            label: "New issue",
            keywords: ["create", "add"],
            icon: <Plus size={iconSize} />,
            keys: "c",
            run: () => close(() => newIssue()),
          },
        ]
      : []),
    {
      ...askAgent,
      value: "ask-agent",
      group: "Actions",
      label: "Ask Agent",
      when: "browsing",
    },
    {
      value: "theme",
      group: "Actions",
      label: light ? "Use dark theme" : "Use light theme",
      keywords: ["dark", "light", "appearance", "mode"],
      icon: light ? <Moon size={iconSize} /> : <Sun size={iconSize} />,
      run: () =>
        appearance.save({
          ...appearance.settings,
          theme: light ? "dark" : "light",
        }),
    },
    ...(help
      ? [
          {
            value: "shortcuts",
            group: "Actions",
            label: "Keyboard shortcuts",
            keywords: ["help", "keys"],
            icon: <Keyboard size={iconSize} />,
            keys: "?",
            run: () => close(() => void help.run(new KeyboardEvent("keydown"))),
          },
        ]
      : []),
    {
      value: "sign-out",
      group: "Actions",
      label: "Sign out",
      keywords: ["log", "logout"],
      icon: <LogOut size={iconSize} />,
      when: "searching",
      run: () => close(onSignOut),
    },
    ...navigationFor(access).map(({ href, label, icon: Icon }) => ({
      value: `page:${href}`,
      group: "Go to",
      label,
      icon: <Icon size={iconSize} />,
      keys: goToKeys.get(href),
      run: go(href),
    })),
    ...workspace.projects.map((project) => ({
      value: `project:${project.id}`,
      group: "Projects",
      label: project.name,
      icon: <FolderKanban size={iconSize} />,
      meta: teamName(project.teamId),
      when: "searching" as const,
      run: go(`/cloud/projects/${project.id}`),
    })),
    ...workspace.teams.map((team) => ({
      value: `team:${team.id}`,
      group: "Teams",
      label: team.name,
      keywords: [team.key],
      icon: <Users size={iconSize} />,
      when: "searching" as const,
      run: go(`/cloud/teams/${team.id}`),
    })),
    ...workspace.cycles.map((cycle) => ({
      value: `cycle:${cycle.id}`,
      group: "Cycles",
      label: cycle.name,
      icon: <CalendarRange size={iconSize} />,
      meta: teamName(cycle.teamId),
      when: "searching" as const,
      run: go(`/cloud/cycles/${cycle.id}`),
    })),
    ...views.map((view) => ({
      value: `view:${view.id}`,
      group: "Views",
      label: view.name,
      icon: <Bookmark size={iconSize} />,
      run: go(savedViewHref(view)),
    })),
    ...devices.map((device) => ({
      value: `client:${device.instanceId}`,
      group: "Clients",
      label: device.displayName,
      icon: (
        <span className="cloud-device-status" data-status={device.status} />
      ),
      meta: device.status === "online" ? "Online" : "Offline",
      when: "searching" as const,
      run: go(`/instances/${encodeURIComponent(device.instanceId)}`),
    })),
    ...settingsNavigation(workspace.actor)
      .flatMap((group) => group.entries)
      .map((entry) => ({
        value: `settings:${entry.id}`,
        group: "Settings",
        label: entry.label,
        keywords: settingsSections[entry.id].keywords,
        icon: <Settings2 size={iconSize} />,
        when: "searching" as const,
        run: go(entry.href),
      })),
    {
      ...askAgent,
      value: "ask-agent-query",
      group: agentGroup,
      label: `Ask Agent “${query.trim()}”`,
      when: "searching",
    },
  ];
}
