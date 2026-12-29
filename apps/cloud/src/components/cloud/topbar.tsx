"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, Menu, SquarePen } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { pageHelp } from "@/lib/cloud-page-help";
import type { SavedView } from "@/lib/cloud-view-contract";
import { settingsPageLabel } from "@/lib/settings-navigation";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  currentNavigationLabel,
  sidebarAccess,
  type NavigationSection,
} from "./navigation";
import { useNewIssue } from "./new-issue";
import { PageHelp } from "./page-help";
import { QuickNavigation } from "./palette/quick-navigation";

const desktopQuery = "(min-width: 801px)";

export function Topbar({
  workspace,
  views,
  section,
  navigation,
  menuOpen,
  onMenuOpenChange,
  onSignOut,
}: {
  workspace: CloudWorkspace;
  views: SavedView[];
  section: NavigationSection | null;
  navigation: ReactNode;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onSignOut: () => void;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const newIssue = useNewIssue();
  const help = section && pageHelp.get(section.page.href);
  const settingsLabel = settingsPageLabel(pathname, workspace.teams);
  const label =
    settingsLabel ??
    currentNavigationLabel(
      sidebarAccess(workspace),
      pathname,
      new URLSearchParams(search),
    );
  useEffect(() => {
    const media = matchMedia(desktopQuery);
    const close = () => {
      if (media.matches) onMenuOpenChange(false);
    };
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, [onMenuOpenChange]);
  return (
    <header className="cloud-topbar">
      <Sheet open={menuOpen} onOpenChange={onMenuOpenChange}>
        <SheetTrigger asChild>
          <Button
            className="cloud-menu-trigger"
            variant="ghost"
            size="icon"
            aria-label="Open navigation"
          >
            <Menu />
          </Button>
        </SheetTrigger>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="cloud-sidebar cloud-sidebar-mobile">{navigation}</div>
        </SheetContent>
      </Sheet>
      <div className="cloud-breadcrumb">
        <span>{settingsLabel ? "Settings" : workspace.organization.name}</span>
        {label && (
          <>
            <ChevronRight size={13} aria-hidden="true" />
            <span>{label}</span>
          </>
        )}
      </div>
      <div className="cloud-topbar-actions">
        {section && help && (
          <PageHelp
            key={section.page.href}
            page={section.page}
            content={help}
          />
        )}
        <QuickNavigation
          workspace={workspace}
          views={views}
          onSignOut={onSignOut}
        />
        {newIssue && (
          <button
            type="button"
            className="cloud-topbar-button cloud-mobile-create"
            aria-label="New issue"
            onClick={() => newIssue()}
          >
            <SquarePen size={16} />
          </button>
        )}
      </div>
    </header>
  );
}
