import { defaultFilter } from "cmdk";
import type { ReactNode } from "react";

export interface PaletteEntry {
  value: string;
  group: string;
  label: string;
  title?: string | null;
  keywords?: readonly string[];
  icon: ReactNode;
  meta?: string;
  keys?: string;
  when?: "browsing" | "searching";
  run: () => void;
}

export interface PaletteGroup {
  name: string;
  entries: PaletteEntry[];
}

export const issueGroup = "Issues";
export const agentGroup = "Agent";

const identifierRank = 5;
const labelRank = 4;
const wordRank = 3;
const issueRank = 2;
const agentRank = 0.0001;

export function rankEntry(entry: PaletteEntry, search: string): number {
  if (entry.group === agentGroup) return agentRank;
  const query = search.trim().toLowerCase();
  const label = entry.label.toLowerCase();
  if (entry.group === issueGroup)
    return label === query ? identifierRank : issueRank;
  if (label.startsWith(query)) return labelRank;
  const words = [...label.split(" "), ...(entry.keywords ?? [])];
  if (words.some((word) => word.toLowerCase().startsWith(query)))
    return wordRank;
  return defaultFilter(words.join(" "), query, []);
}

export function outranksIssues(entry: PaletteEntry, search: string): boolean {
  return rankEntry(entry, search) > issueRank;
}

export function arrangeEntries(
  entries: readonly PaletteEntry[],
  search: string,
): PaletteGroup[] {
  const searching = search.trim() !== "";
  const groups = new Map<
    string,
    { top: number; ranked: { entry: PaletteEntry; rank: number }[] }
  >();
  for (const entry of entries) {
    if (entry.when === (searching ? "browsing" : "searching")) continue;
    const rank = searching ? rankEntry(entry, search) : 1;
    if (!rank) continue;
    const group = groups.get(entry.group) ?? { top: 0, ranked: [] };
    group.top = Math.max(group.top, rank);
    group.ranked.push({ entry, rank });
    groups.set(entry.group, group);
  }
  return [...groups]
    .sort(([, first], [, second]) => second.top - first.top)
    .map(([name, { ranked }]) => ({
      name,
      entries: ranked
        .sort((first, second) => second.rank - first.rank)
        .map(({ entry }) => entry),
    }));
}
