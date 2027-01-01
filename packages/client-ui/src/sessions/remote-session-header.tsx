import { GitBranch, PencilLine, Pin, Trash2 } from "lucide-react";
import { useState, type JSX } from "react";
import type { ProductSession } from "@machdoch/fleet-protocol";
import type {
  FleetOperationTransport,
  RemoteSessionHeaderProps,
} from "@machdoch/product-ui";
import { RemoteSessionGitBranchControl } from "../git-branch/remote-session-git-branch-control";
import {
  RemoteSessionRemovalDialog,
  type SessionRemovalKind,
} from "./remote-session-removal-dialog";
import {
  SessionHeaderLayout,
  SessionTagsInput,
  SessionTitleHeading,
  SessionTitleInput,
  type SessionHeaderAction,
} from "./session-header-layout";
import { useCommittedText } from "./use-committed-text";

const MAX_SESSION_TAGS = 24;

const parseTags = (value: string): string[] =>
  [
    ...new Set(
      value
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, MAX_SESSION_TAGS);

const isPinned = (session: ProductSession): boolean =>
  session.pinnedAt !== undefined;

export function RemoteSessionHeader({
  session,
  pending,
  onCommand,
  onOpenSessions,
  workspaceTransport,
}: RemoteSessionHeaderProps & {
  workspaceTransport: FleetOperationTransport;
}): JSX.Element {
  const [removal, setRemoval] = useState<SessionRemovalKind | null>(null);
  const title = useCommittedText({
    value: session.title,
    pending,
    normalize: (draft) => draft.trim() || session.title,
    commit: (nextTitle) =>
      onCommand({
        kind: "rename-session",
        sessionId: session.id,
        title: nextTitle,
      }),
  });
  const tags = useCommittedText({
    value: session.tags.join(", "),
    pending,
    normalize: (draft) => parseTags(draft).join(", "),
    commit: (nextTags) =>
      onCommand({
        kind: "tag-session",
        sessionId: session.id,
        tags: parseTags(nextTags),
      }),
  });
  const quickChat = session.specialKind === "quick-voice";
  const actions: SessionHeaderAction[] = [
    ...(session.canPin || !quickChat
      ? [
          {
            label: isPinned(session) ? "Unpin session" : "Pin session",
            icon: Pin,
            pressed: isPinned(session),
            disabled: pending || !session.canPin,
            onSelect: () =>
              void onCommand({ kind: "pin-session", sessionId: session.id }),
          },
        ]
      : []),
    ...(session.canBranch || !quickChat
      ? [
          {
            label: "Branch session",
            icon: GitBranch,
            disabled: pending || !session.canBranch,
            onSelect: () =>
              void onCommand({ kind: "branch-session", sessionId: session.id }),
          },
        ]
      : []),
    ...(quickChat
      ? [
          {
            label: "Clear Quick Chat history",
            icon: Trash2,
            buttonText: "Clear",
            disabled: pending,
            onSelect: () => setRemoval("history"),
          },
        ]
      : []),
    ...(session.canRename
      ? [
          {
            label: "Rename session",
            icon: PencilLine,
            disabled: pending,
            onSelect: title.startEditing,
          },
        ]
      : []),
    ...(session.canDelete || !quickChat
      ? [
          {
            label: "Delete session",
            icon: Trash2,
            destructive: true,
            disabled: pending || !session.canDelete,
            onSelect: () => setRemoval("session"),
          },
        ]
      : []),
  ];

  return (
    <>
      <SessionHeaderLayout
        onOpenSessions={onOpenSessions}
        heading={
          title.editing ? (
            <SessionTitleInput {...title.inputProps} />
          ) : (
            <SessionTitleHeading>{session.title}</SessionTitleHeading>
          )
        }
        tools={
          <RemoteSessionGitBranchControl
            session={session}
            onCommand={onCommand}
            workspaceTransport={workspaceTransport}
          />
        }
        tagsInput={<SessionTagsInput {...tags.inputProps} />}
        actions={actions}
      />
      {removal ? (
        <RemoteSessionRemovalDialog
          kind={removal}
          session={session}
          pending={pending}
          onCommand={onCommand}
          onClose={() => setRemoval(null)}
        />
      ) : null}
    </>
  );
}
