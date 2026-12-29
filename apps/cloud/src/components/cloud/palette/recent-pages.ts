import type { ChatContextKind } from "@/lib/cloud-chat-contract";

export interface RecentPage {
  href: string;
  kind: ChatContextKind;
  label: string;
  title: string | null;
}

const storageKey = "machdoch.cloud.recent-pages";
const maximumPages = 6;

export function readRecentPages(): RecentPage[] {
  const stored = sessionStorage.getItem(storageKey);
  if (!stored) return [];
  try {
    return JSON.parse(stored) as RecentPage[];
  } catch {
    sessionStorage.removeItem(storageKey);
    return [];
  }
}

export function rememberPage(page: RecentPage): void {
  const pages = [
    page,
    ...readRecentPages().filter((entry) => entry.href !== page.href),
  ];
  sessionStorage.setItem(
    storageKey,
    JSON.stringify(pages.slice(0, maximumPages)),
  );
}
