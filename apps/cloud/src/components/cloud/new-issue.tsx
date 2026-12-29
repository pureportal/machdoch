"use client";

import dynamic from "next/dynamic";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { holderCan } from "@/lib/cloud-permissions";
import type { NewIssueContext } from "./issue-create-dialog";
import { useIdlePreload } from "./use-idle-preload";

const loadDialog = () =>
  import("./issue-create-dialog").then((module) => module.IssueCreateDialog);
const IssueCreateDialog = dynamic(loadDialog, { ssr: false });

type OpenNewIssue = (context?: NewIssueContext) => void;

const NewIssueDialogContext = createContext<OpenNewIssue | null>(null);

export function useNewIssue(): OpenNewIssue | null {
  return useContext(NewIssueDialogContext);
}

export function NewIssueProvider({
  workspace,
  children,
}: {
  workspace: CloudWorkspace;
  children: ReactNode;
}) {
  const [context, setContext] = useState<NewIssueContext | null>(null);
  const open = useCallback<OpenNewIssue>((next = {}) => setContext(next), []);
  const available =
    holderCan(workspace.actor, "issues.edit") && workspace.teams.length > 0;
  useIdlePreload(loadDialog);
  return (
    <NewIssueDialogContext.Provider value={available ? open : null}>
      {children}
      {context && (
        <IssueCreateDialog
          workspace={workspace}
          {...context}
          onClose={() => setContext(null)}
        />
      )}
    </NewIssueDialogContext.Provider>
  );
}
