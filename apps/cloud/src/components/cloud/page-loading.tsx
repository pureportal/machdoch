"use client";

import { usePathname } from "next/navigation";
import { settingsPageLabel } from "@/lib/settings-navigation";
import { PageHeader, useNavigationSection } from "./page-header";

function Skeleton({ rows }: { rows: number }) {
  return (
    <div className="cloud-skeleton" role="status">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, index) => (
        <span className="cloud-skeleton-row" key={index} />
      ))}
    </div>
  );
}

export function PageLoading() {
  const pathname = usePathname();
  const section = useNavigationSection();
  if (pathname.startsWith("/cloud/settings"))
    return (
      <div className="cloud-settings-page">
        <PageHeader title={settingsPageLabel(pathname, []) ?? "Settings"} />
        <Skeleton rows={4} />
      </div>
    );
  if (section?.fullBleed)
    return (
      <div className="cloud-inbox-layout">
        <div className="cloud-inbox-pane cloud-skeleton-pane">
          <Skeleton rows={12} />
        </div>
      </div>
    );
  return (
    <>
      {section ? (
        <PageHeader title={section.page.label} />
      ) : (
        <div className="cloud-skeleton">
          <span className="cloud-skeleton-title" />
        </div>
      )}
      <Skeleton rows={12} />
    </>
  );
}
