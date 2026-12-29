"use client";

import { createContext, useContext, type ReactNode } from "react";

const TeamKeysContext = createContext<readonly string[]>([]);

export function useTeamKeys(): readonly string[] {
  return useContext(TeamKeysContext);
}

export function TeamKeysProvider({
  keys,
  children,
}: {
  keys: readonly string[];
  children: ReactNode;
}) {
  return (
    <TeamKeysContext.Provider value={keys}>{children}</TeamKeysContext.Provider>
  );
}
