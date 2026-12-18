import { redirect, notFound } from "next/navigation";
import { settingsHref } from "@/lib/settings-navigation";

const pages: Record<string, (id: string) => string> = {
  comment: (id) => `/cloud/comments/${encodeURIComponent(id)}`,
  cycle: (id) => `/cloud/cycles/${encodeURIComponent(id)}`,
  initiative: (id) => `/cloud/initiatives/${encodeURIComponent(id)}`,
  issue: (id) => `/cloud/issues/${encodeURIComponent(id)}`,
  label: () => settingsHref("issue-labels"),
  member: () => settingsHref("members"),
  milestone: (id) => `/cloud/milestones/${encodeURIComponent(id)}`,
  organization: () => settingsHref("branding"),
  poker_round: (id) => `/cloud/poker-rounds/${encodeURIComponent(id)}`,
  project: (id) => `/cloud/projects/${encodeURIComponent(id)}`,
  project_update: (id) => `/cloud/project-updates/${encodeURIComponent(id)}`,
  pull_request: (id) => `/cloud/pull-requests/${encodeURIComponent(id)}`,
  role: () => settingsHref("roles"),
  task: (id) => `/cloud/tasks/${encodeURIComponent(id)}`,
  team: (id) => `/cloud/teams/${encodeURIComponent(id)}`,
  view: (id) => `/cloud/views/${encodeURIComponent(id)}`,
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ type: string; id: string }> },
) {
  const { type, id } = await params;
  const page = Object.hasOwn(pages, type) ? pages[type] : undefined;
  if (!page) notFound();
  redirect(page(id));
}
