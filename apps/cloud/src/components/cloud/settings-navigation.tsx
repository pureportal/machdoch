"use client";

import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  Bot,
  Cable,
  Clock,
  CreditCard,
  Flag,
  GitPullRequest,
  KeyRound,
  Link2,
  ListChecks,
  LockKeyhole,
  LogIn,
  Mail,
  MessageSquareText,
  Palette,
  GitBranch,
  Plug,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tag,
  UserRound,
  Users,
  Activity,
  Brain,
  CircleDot,
  Webhook,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import {
  settingsNavigation,
  settingsTeamTree,
  teamSettingsHref,
  type SettingsSectionId,
  type SettingsTeamNode,
} from "@/lib/settings-navigation";
import { IntentLink } from "./intent-link";
import { moveWithin } from "./keyboard/page-focus";
import { useShortcuts } from "./keyboard/shortcut-provider";
import { SearchField } from "./search-field";
import { Section, SidebarLink, useCollapsed } from "./sidebar-parts";

const sectionIcons: Record<SettingsSectionId, LucideIcon> = {
  setup: ListChecks,
  preferences: SlidersHorizontal,
  profile: UserRound,
  notifications: Bell,
  "code-reviews": GitPullRequest,
  security: LockKeyhole,
  "connected-apps": Plug,
  "access-tokens": KeyRound,
  "connect-agent": Cable,
  webhooks: Webhook,
  "connected-accounts": Link2,
  "agent-personalization": Sparkles,
  "issue-labels": Tag,
  "workflow-states": CircleDot,
  slas: Clock,
  "project-statuses": Flag,
  "project-updates": MessageSquareText,
  ai: Bot,
  execution: Server,
  automations: Zap,
  "customer-requests": Users,
  pulse: Activity,
  integrations: Plug,
  git: GitBranch,
  members: Users,
  roles: Shield,
  sso: KeyRound,
  "organization-apps": Plug,
  "sign-in": LogIn,
  email: Mail,
  branding: Palette,
  plan: CreditCard,
  mimorii: Brain,
};

function TeamLinks({
  nodes,
  onNavigate,
}: {
  nodes: SettingsTeamNode[];
  onNavigate: () => void;
}) {
  return nodes.map((node) => (
    <div key={node.team.id}>
      <SidebarLink
        item={{
          href: teamSettingsHref(node.team.id, "workflow"),
          paths: [`/cloud/settings/teams/${node.team.id}`],
          label: node.team.name,
        }}
        onNavigate={onNavigate}
      />
      {node.children.length > 0 && (
        <div className="cloud-navigation-nested">
          <TeamLinks nodes={node.children} onNavigate={onNavigate} />
        </div>
      )}
    </div>
  ));
}

export function SettingsNavigation({
  workspace,
  returnHref,
  onNavigate,
}: {
  workspace: CloudWorkspace;
  returnHref: string;
  onNavigate: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const sections = useCollapsed();
  const groups = settingsNavigation(workspace.actor, query);
  const teams = settingsTeamTree(workspace.teams);
  const firstResult = query && groups[0]?.entries[0];
  useShortcuts([
    {
      keys: ["escape"],
      label: "Close settings",
      group: "General",
      run: () => router.push(returnHref),
    },
  ]);
  return (
    <>
      <div className="cloud-sidebar-header cloud-settings-sidebar-header">
        <IntentLink
          href={returnHref}
          className="cloud-settings-close"
          aria-label="Close settings"
          title="Close settings"
          onClick={onNavigate}
        >
          <ArrowLeft size={15} strokeWidth={1.7} />
        </IntentLink>
        <strong>Settings</strong>
      </div>
      <SearchField
        className="cloud-settings-search"
        label="Search settings"
        value={query}
        onChange={setQuery}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !firstResult) return;
          event.preventDefault();
          setQuery("");
          onNavigate();
          router.push(firstResult.href);
        }}
      />
      <nav
        aria-label="Settings"
        className="cloud-navigation-groups"
        onKeyDown={moveWithin}
      >
        {groups.map((group) => (
          <Section
            key={group.id}
            label={group.label}
            open={query !== "" || sections.isOpen(`settings-${group.id}`)}
            onToggle={() => sections.toggle(`settings-${group.id}`)}
          >
            {group.entries.map((entry) => (
              <SidebarLink
                key={entry.id}
                item={{
                  href: entry.href,
                  label: entry.label,
                  icon: sectionIcons[entry.id],
                }}
                onNavigate={onNavigate}
              />
            ))}
          </Section>
        ))}
        {!query && teams.length > 0 && (
          <Section
            label="Teams"
            open={sections.isOpen("settings-teams")}
            onToggle={() => sections.toggle("settings-teams")}
          >
            <TeamLinks nodes={teams} onNavigate={onNavigate} />
          </Section>
        )}
        {query && groups.length === 0 && (
          <p className="cloud-settings-search-empty">No matching settings</p>
        )}
      </nav>
    </>
  );
}
