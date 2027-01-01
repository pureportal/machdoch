"use client";

import { holderCan } from "@/lib/cloud-permissions";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardType,
  Copy,
  Ellipsis,
  GitBranch,
  Hash,
  Laptop,
  Link2,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { StableText } from "@/components/stable-text";
import {
  availableIssueAgentActions,
  issueAgentActions,
} from "@/lib/agent-quick-actions";
import type { CloudIssue, CloudWorkspace } from "@/lib/cloud-contract";
import {
  issueBranchName,
  issuePrompt,
  issueSessionTitle,
} from "@/lib/issue-text";
import { Button } from "@/components/ui/button";
import { FavoriteButton } from "./favorite-button";
import { ClientLaunch } from "./client-launch";
import { IntentLink } from "./intent-link";
import { useShortcuts } from "./keyboard/shortcut-provider";
import { useIssuePropertyShortcuts } from "./keyboard/use-property-shortcuts";
import { PropertyMenu } from "./property-menu";
import { useToast } from "./toast";
import { useAgentShell } from "./agent/agent-shell";

export const issueNavigationKey = "machdoch.cloud.issue-navigation";
const openChat = "chat";

function useIssueNavigation(issueId: string) {
  const [list, setList] = useState<{ ids: string[]; href: string } | null>(
    null,
  );
  useLayoutEffect(() => {
    try {
      const stored = JSON.parse(
        sessionStorage.getItem(issueNavigationKey) ?? "null",
      ) as { ids: string[]; href: string } | null;
      setList(stored && stored.ids.includes(issueId) ? stored : null);
    } catch {
      setList(null);
    }
  }, [issueId]);
  const ids = list?.ids ?? [];
  const index = ids.indexOf(issueId);
  return {
    index,
    total: ids.length,
    previous: ids[index - 1] ?? null,
    next: index === -1 ? null : (ids[index + 1] ?? null),
    listHref: list?.href ?? "/cloud/issues",
  };
}

export function IssueHeader({
  issue,
  workspace,
  favorite,
  writable,
  saveState,
  onArchive,
  delegate,
}: {
  issue: CloudIssue;
  workspace: CloudWorkspace;
  favorite: boolean;
  writable: boolean;
  saveState: string;
  onArchive: () => void;
  delegate: React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const agent = useAgentShell();
  const navigation = useIssueNavigation(issue.id);
  const team = workspace.teams.find((entry) => entry.id === issue.teamId)!;
  const project = workspace.projects.find(
    (entry) => entry.id === issue.projectId,
  );
  const cycle = workspace.cycles.find((entry) => entry.id === issue.cycleId);
  const go = (target: string | null) => {
    if (target) router.push(`/cloud/issues/${target}`);
  };
  useShortcuts([
    {
      keys: ["j"],
      label: "Next issue",
      group: "This page",
      run: () => go(navigation.next),
    },
    {
      keys: ["k"],
      label: "Previous issue",
      group: "This page",
      run: () => go(navigation.previous),
    },
    {
      keys: ["escape"],
      label: "Back to issues",
      group: "This page",
      run: () => router.push(navigation.listHref),
    },
  ]);
  useIssuePropertyShortcuts(writable);
  function copy(value: string, label: string) {
    void navigator.clipboard
      .writeText(value)
      .then(() => toast(`${label} copied`))
      .catch(() => toast("Copy failed", "error"));
  }
  return (
    <header className="cloud-issue-header">
      <nav className="cloud-issue-breadcrumb" aria-label="Issue location">
        <IntentLink
          className="cloud-page-back"
          href={navigation.listHref}
          aria-label="Back to issues"
          title="Back to issues"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </IntentLink>
        <IntentLink href={`/cloud/issues?teamId=${team.id}`}>
          {team.name}
        </IntentLink>
        <ChevronRight size={13} aria-hidden="true" />
        {project && (
          <>
            <IntentLink href={`/cloud/projects/${project.id}`}>
              {project.name}
            </IntentLink>
            <ChevronRight size={13} aria-hidden="true" />
          </>
        )}
        {!project && cycle && (
          <>
            <IntentLink href={`/cloud/cycles/${cycle.id}`}>
              {cycle.name}
            </IntentLink>
            <ChevronRight size={13} aria-hidden="true" />
          </>
        )}
        <h1 className="cloud-issue-key">{issue.identifier}</h1>
        <FavoriteButton kind="issue" id={issue.id} initial={favorite} />
        {writable && (
          <PropertyMenu
            label="Issue actions"
            options={[
              {
                value: "archive",
                label: issue.archived ? "Restore issue" : "Archive issue",
                icon: issue.archived ? (
                  <ArchiveRestore size={14} />
                ) : (
                  <Archive size={14} />
                ),
              },
            ]}
            onSelect={onArchive}
          >
            <button
              type="button"
              className="cloud-icon-button"
              aria-label="Issue actions"
            >
              <Ellipsis size={14} />
            </button>
          </PropertyMenu>
        )}
        {issue.archived && <span className="cloud-issue-flag">Archived</span>}
        <span role="status" className="cloud-issue-save-state">
          <StableText value={saveState} options={["Saving…", "Saved"]} />
        </span>
      </nav>
      <div className="cloud-issue-actions">
        {navigation.total > 1 && (
          <span className="cloud-issue-navigation">
            <span>
              {navigation.index + 1} / {navigation.total}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next issue"
              aria-keyshortcuts="J"
              disabled={!navigation.next}
              onClick={() => go(navigation.next)}
            >
              <ChevronDown />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous issue"
              aria-keyshortcuts="K"
              disabled={!navigation.previous}
              onClick={() => go(navigation.previous)}
            >
              <ChevronUp />
            </Button>
          </span>
        )}
        <PropertyMenu
          label="Copy"
          align="end"
          options={[
            { value: "link", label: "Copy link", icon: <Link2 size={14} /> },
            { value: "id", label: "Copy ID", icon: <Hash size={14} /> },
            {
              value: "branch",
              label: "Copy branch name",
              icon: <GitBranch size={14} />,
            },
            {
              value: "prompt",
              label: "Copy as prompt",
              icon: <ClipboardType size={14} />,
            },
          ]}
          onSelect={(value) => {
            if (value === "link") copy(location.href, "Link");
            else if (value === "id") copy(issue.identifier, "ID");
            else if (value === "branch")
              copy(
                issueBranchName(issue.identifier, issue.title),
                "Branch name",
              );
            else
              copy(
                issuePrompt(
                  issue,
                  `${location.origin}/cloud/issues/${issue.id}`,
                ),
                "Prompt",
              );
          }}
        >
          <button
            type="button"
            className="cloud-icon-button"
            aria-label="Copy"
            title="Copy"
          >
            <Copy size={14} />
          </button>
        </PropertyMenu>
        {delegate}
        {holderCan(workspace.actor, "ai.tasks") && (
          <ClientLaunch
            label="Open in client"
            icon={<Laptop />}
            branch={issueBranchName(issue.identifier, issue.title)}
            draft={() => ({
              title: issueSessionTitle(issue.identifier, issue.title),
              prompt: issuePrompt(
                issue,
                `${location.origin}/cloud/issues/${issue.id}`,
              ),
            })}
          />
        )}
        <PropertyMenu
          label="Ask Agent"
          align="end"
          options={[
            ...(writable
              ? availableIssueAgentActions(workspace.actor).map((action) => ({
                  value: action.id,
                  label: action.label,
                  icon: <Sparkles size={14} aria-hidden="true" />,
                }))
              : []),
            {
              value: openChat,
              label: "Open chat",
              icon: <MessageSquare size={14} aria-hidden="true" />,
            },
          ]}
          onSelect={(value) => {
            const action = issueAgentActions.find(
              (entry) => entry.id === value,
            );
            if (action)
              agent.openPanel(null, action.prompt(issue.identifier), true);
            else agent.openPanel(null);
          }}
        >
          <Button variant="ghost" size="sm">
            <Sparkles />
            Agent
          </Button>
        </PropertyMenu>
      </div>
    </header>
  );
}
