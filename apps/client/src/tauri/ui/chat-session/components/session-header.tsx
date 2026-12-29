import { GitBranch, PencilLine, Pin, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";
import { SubmitShortcut } from "@machdoch/media-studio/tauri/ui/components/ui/submit-shortcut.js";
import type { ChatSessionRecord } from "../../chat-session.model";
import { SessionGitBranchControl } from "@machdoch/client-ui/git-branch/session-git-branch-control";
import {
  SessionHeaderLayout,
  SessionTagsInput,
  SessionTitleHeading,
  SessionTitleInput,
  type SessionHeaderAction,
} from "@machdoch/client-ui/sessions/session-header-layout";
import { switchWorkspaceGitBranches } from "../../runtime";
import { workspaceGitBranchStatusStore } from "../../workspace-management/workspace-git-branch-status-store";
import { workspaceGitChangeMonitor } from "../../workspace-management/workspace-git-change-monitor";
import { workspaceGitSummaryStore } from "../../workspace-management/workspace-git-summary-store";
import { WorkspaceDockToggles } from "./workspace-dock-toggles";
import { WorkspaceQuickAccessControl } from "./workspace-quick-access-control";
import { WorkspaceRunDialogControl } from "./workspace-run-dialog-control";
import { SessionVariablesControl } from "./session-variables-control";

export interface SessionHeaderProps {
  onOpenSessions?: () => void;
  onOpenWorkspaces?: () => boolean;
  activeSession: ChatSessionRecord;
  currentSessionTitle: string;
  isRenamingSession: boolean;
  renameValue: string;
  canRenameSession: boolean;
  canDeleteSession: boolean;
  canEditSessionMetadata: boolean;
  canPinSession: boolean;
  canBranchSession: boolean;
  primaryTaskRunning: boolean;
  workspaceTaskRunning: boolean;
  showClearSessionHistory: boolean;
  canClearSessionHistory: boolean;
  onTagCommit: (tags: string[]) => void;
  onGitBranchCommit: (branchName: string | null) => void;
  onPromptVariablesCommit: (promptVariables: Record<string, string>) => void;
  onTogglePinnedSession: () => void;
  onBranchSession: () => void;
  onRenameValueChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onCreateSession: () => void;
  onStartRename: () => void;
  onClearSessionHistory: () => void;
  onDeleteSession: () => void;
}

export const SessionHeader = ({
  onOpenSessions,
  onOpenWorkspaces,
  activeSession,
  currentSessionTitle,
  isRenamingSession,
  renameValue,
  canRenameSession,
  canDeleteSession,
  canEditSessionMetadata,
  canPinSession,
  canBranchSession,
  primaryTaskRunning,
  workspaceTaskRunning,
  showClearSessionHistory,
  canClearSessionHistory,
  onTagCommit,
  onGitBranchCommit,
  onPromptVariablesCommit,
  onTogglePinnedSession,
  onBranchSession,
  onRenameValueChange,
  onRenameCommit,
  onRenameCancel,
  onStartRename,
  onClearSessionHistory,
  onDeleteSession,
}: SessionHeaderProps): JSX.Element => {
  const [tagDraft, setTagDraft] = useState("");
  const tagSessionIdRef = useRef(activeSession.id);
  const lastExternalTagsRef = useRef(activeSession.tags.join(", "));
  const isPinned = typeof activeSession.pinnedAt === "number";

  useEffect(() => {
    const nextExternalTags = activeSession.tags.join(", ");

    if (tagSessionIdRef.current !== activeSession.id) {
      tagSessionIdRef.current = activeSession.id;
      lastExternalTagsRef.current = nextExternalTags;
      setTagDraft(nextExternalTags);
      return;
    }

    const previousExternalTags = lastExternalTagsRef.current;
    lastExternalTagsRef.current = nextExternalTags;
    setTagDraft((currentDraft) =>
      currentDraft === previousExternalTags ? nextExternalTags : currentDraft,
    );
  }, [activeSession.id, activeSession.tags]);

  const commitTags = (): void => {
    onTagCommit(
      tagDraft
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    );
  };

  const actions: SessionHeaderAction[] = [
    ...(canPinSession
      ? [
          {
            label: isPinned ? "Unpin session" : "Pin session",
            icon: Pin,
            pressed: isPinned,
            onSelect: onTogglePinnedSession,
          },
        ]
      : []),
    ...(canBranchSession
      ? [
          {
            label: "Branch session",
            icon: GitBranch,
            onSelect: onBranchSession,
          },
        ]
      : []),
    ...(showClearSessionHistory
      ? [
          {
            label: "Clear Quick Chat history",
            icon: Trash2,
            buttonText: "Clear",
            disabled: !canClearSessionHistory,
            onSelect: onClearSessionHistory,
          },
        ]
      : []),
    ...(canRenameSession
      ? [{ label: "Rename session", icon: PencilLine, onSelect: onStartRename }]
      : []),
    ...(canDeleteSession
      ? [
          {
            label: "Delete session",
            icon: Trash2,
            destructive: true,
            onSelect: onDeleteSession,
          },
        ]
      : []),
  ];

  return (
    <SessionHeaderLayout
      onOpenSessions={onOpenSessions}
      actions={actions}
      heading={
        isRenamingSession ? (
          <SubmitShortcut asChild onSubmitShortcut={onRenameCommit}>
            <SessionTitleInput
              value={renameValue}
              onChange={(event) => onRenameValueChange(event.target.value)}
              onBlur={onRenameCommit}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault();
                  onRenameCommit();
                }

                if (event.key === "Escape") {
                  event.preventDefault();
                  onRenameCancel();
                }
              }}
            />
          </SubmitShortcut>
        ) : (
          <SessionTitleHeading>{currentSessionTitle}</SessionTitleHeading>
        )
      }
      tools={
        <>
          {canEditSessionMetadata ? (
            <SessionGitBranchControl
              sessionId={activeSession.id}
              workspaceRoot={activeSession.workspace}
              branchName={activeSession.gitBranch}
              workspaceTaskRunning={workspaceTaskRunning}
              store={workspaceGitBranchStatusStore}
              switchBranches={switchWorkspaceGitBranches}
              onBranchChange={onGitBranchCommit}
              onSwitched={(root) => {
                workspaceGitSummaryStore.request(root, { force: true });
                workspaceGitChangeMonitor.sync(root);
              }}
            />
          ) : null}
          <WorkspaceQuickAccessControl
            workspaceRoot={activeSession.workspace}
            primaryTaskRunning={primaryTaskRunning}
            onOpenWorkspaces={onOpenWorkspaces}
          />
          <WorkspaceDockToggles workspaceRoot={activeSession.workspace} />
          <WorkspaceRunDialogControl
            workspaceRoot={activeSession.workspace}
            primaryTaskRunning={primaryTaskRunning}
          />
          {canEditSessionMetadata ? (
            <SessionVariablesControl
              promptVariables={activeSession.promptVariables}
              onCommit={onPromptVariablesCommit}
            />
          ) : null}
        </>
      }
      tagsInput={
        canEditSessionMetadata ? (
          <SubmitShortcut asChild onSubmitShortcut={commitTags}>
            <SessionTagsInput
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onBlur={commitTags}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault();
                  commitTags();
                }

                if (event.key === "Escape") {
                  event.preventDefault();
                  setTagDraft(activeSession.tags.join(", "));
                }
              }}
            />
          </SubmitShortcut>
        ) : undefined
      }
    />
  );
};
