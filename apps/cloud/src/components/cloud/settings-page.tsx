"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageHeader } from "./page-header";

const ActionsContext = createContext<HTMLElement | null>(null);

export function SettingsPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return (
    <ActionsContext.Provider value={actions}>
      <div className="cloud-settings-page">
        <PageHeader title={title}>
          <div ref={setActions} className="cloud-settings-actions" />
        </PageHeader>
        {children}
      </div>
    </ActionsContext.Provider>
  );
}

export function SettingsActions({ children }: { children: ReactNode }) {
  const actions = useContext(ActionsContext);
  return actions && createPortal(children, actions);
}
