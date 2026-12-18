"use client";

import { createAuthClient } from "@pureportal/auth-react";
import { holderCan } from "@/lib/cloud-permissions";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  LogOut,
  Menu,
  Settings2,
  SlidersHorizontal,
  SquarePen,
  UserRound,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { SavedView } from "@/lib/cloud-view-contract";
import type { CloudFavorite } from "@/lib/cloud-favorite-contract";
import type { SidebarPreferences } from "@/lib/cloud-sidebar-contract";
import { settingsHref, settingsPageLabel } from "@/lib/settings-navigation";
import { pageHelp } from "@/lib/cloud-page-help";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { allPages, api, call } from "@/api/client";
import { cloudRequest } from "./api-client";
import { CloudStepUp } from "./cloud-auth";
import { inboxChangedEvent } from "./inbox";
import {
  isNavigationActive,
  navigationFor,
  navigationSection,
  sidebarAccess,
  pageNavigation,
} from "./navigation";
import { SectionNavigation } from "./section-navigation";
import { SettingsNavigation } from "./settings-navigation";
import { PageHelp } from "./page-help";
import { BrandMark } from "./brand-mark";
import { BrandFavicon, BrandStyle } from "./brand-theme";
import { PersonAvatar } from "./person-avatar";
import { PropertyMenu } from "./property-menu";
import { SidebarCustomizeDialog } from "./sidebar-customize-dialog";
import { QuickNavigation } from "./quick-navigation";
import { Sidebar } from "./sidebar";
import { ToastProvider } from "./toast";
import { TeamKeysProvider } from "./cloud-markdown";
import { AgentShellProvider } from "./agent/agent-shell";
import { AgentPanel } from "./agent/agent-panel";
import { AgentStatusBar } from "./agent/agent-status-bar";
import { favoritesChangedEvent, triageChangedEvent } from "./events";

const unreadPollMs = 30_000;

function useUnreadCount(initial: number): number {
  const [unread, setUnread] = useState(initial);
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      void cloudRequest<{ unread: number }>("inbox/unread")
        .then((result) => setUnread(result.unread))
        .catch(() => undefined);
    };
    const timer = setInterval(refresh, unreadPollMs);
    window.addEventListener("focus", refresh);
    window.addEventListener(inboxChangedEvent, refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(inboxChangedEvent, refresh);
    };
  }, []);
  return unread;
}

function useFavorites(initial: CloudFavorite[]): CloudFavorite[] {
  const [favorites, setFavorites] = useState(initial);
  useEffect(() => setFavorites(initial), [initial]);
  useEffect(() => {
    const refresh = () =>
      void allPages((cursor) =>
        call(api.GET("/favorites", { params: { query: { cursor } } })),
      )
        .then(setFavorites)
        .catch(() => undefined);
    window.addEventListener(favoritesChangedEvent, refresh);
    return () => window.removeEventListener(favoritesChangedEvent, refresh);
  }, []);
  return favorites;
}

function useTriageCounts(
  initial: Record<string, number>,
): Record<string, number> {
  const [counts, setCounts] = useState(initial);
  useEffect(() => setCounts(initial), [initial]);
  useEffect(() => {
    const refresh = () =>
      void call(api.GET("/triage-counts"))
        .then((result) =>
          setCounts(
            Object.fromEntries(
              result.teams.map((entry) => [entry.teamId, entry.count]),
            ),
          ),
        )
        .catch(() => undefined);
    window.addEventListener(triageChangedEvent, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(triageChangedEvent, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return counts;
}

export function CloudShell({
  workspace,
  unread: initialUnread,
  views,
  favorites: initialFavorites,
  triage: initialTriage,
  sidebar: initialSidebar,
  children,
}: {
  workspace: CloudWorkspace;
  unread: number;
  views: SavedView[];
  favorites: CloudFavorite[];
  triage: Record<string, number>;
  sidebar: SidebarPreferences;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebar, setSidebar] = useState(initialSidebar);
  const [customizing, setCustomizing] = useState(false);
  const teamKeys = useMemo(
    () => workspace.teams.map((team) => team.key),
    [workspace.teams],
  );
  const inSettings = pathname.startsWith("/cloud/settings");
  const search = useSearchParams();
  const access = sidebarAccess(workspace);
  const section = navigationSection(
    access,
    pathname,
    new URLSearchParams(search),
  );
  const help = section && pageHelp.get(section.page.href);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const unread = useUnreadCount(initialUnread);
  const favorites = useFavorites(initialFavorites);
  const triage = useTriageCounts(initialTriage);
  const writable = holderCan(workspace.actor, "issues.edit");
  const items = [...navigationFor({ ...access, git: true }), ...pageNavigation];
  const current =
    items.find((item) =>
      isNavigationActive(item.href, pathname, new URLSearchParams(search)),
    ) ??
    items.find(
      (item) =>
        !item.href.includes("?") &&
        (pathname === item.href || pathname.startsWith(`${item.href}/`)),
    );
  const settingsLabel = settingsPageLabel(pathname, workspace.teams);
  useEffect(() => {
    const media = matchMedia("(min-width: 801px)");
    const close = () => {
      if (media.matches) setOpen(false);
    };
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, []);
  const appNavigation = (
    <>
      <div className="cloud-sidebar-header">
        <PropertyMenu
          label="Workspace"
          options={[
            {
              value: "customize",
              label: "Customize sidebar",
              icon: <SlidersHorizontal size={14} />,
            },
            {
              value: settingsHref("preferences"),
              label: "Settings",
              icon: <Settings2 size={14} />,
            },
            {
              value: settingsHref("profile"),
              label: "Account",
              icon: <UserRound size={14} />,
            },
          ]}
          onSelect={(value) => {
            setOpen(false);
            if (value === "customize") setCustomizing(true);
            else router.push(value);
          }}
        >
          <button type="button" className="cloud-brand">
            <BrandMark identity={workspace.organization} />
            <span className="cloud-brand-text">
              <span>{workspace.organization.name}</span>
            </span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </PropertyMenu>
        {writable && workspace.teams.length > 0 && (
          <Button
            asChild
            size="icon"
            variant="ghost"
            className="cloud-sidebar-action"
          >
            <Link
              href="/cloud/issues?new=1"
              aria-label="New issue"
              onClick={() => setOpen(false)}
            >
              <SquarePen size={15} />
            </Link>
          </Button>
        )}
      </div>
      <Sidebar
        workspace={workspace}
        unread={unread}
        favorites={favorites}
        triage={triage}
        preferences={sidebar}
        onNavigate={() => setOpen(false)}
        onCustomize={() => {
          setOpen(false);
          setCustomizing(true);
        }}
      />
      <div className="cloud-sidebar-footer">
        <Link
          href={settingsHref("profile")}
          onClick={() => setOpen(false)}
          className="cloud-account-link"
          aria-current={
            pathname === settingsHref("profile") ? "page" : undefined
          }
        >
          <PersonAvatar
            name={workspace.actor.name}
            className="cloud-avatar-small"
          />
          <span>{workspace.actor.name}</span>
        </Link>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Sign out"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            void createAuthClient()
              .signOut()
              .then(() => location.assign("/cloud/sign-in"))
              .catch((reason: Error) => {
                setError(reason.message);
                setSigningOut(false);
              });
          }}
        >
          <LogOut size={15} />
        </Button>
      </div>
      {error && (
        <p className="cloud-error px-3" role="alert">
          {error}
        </p>
      )}
    </>
  );
  const navigation = inSettings ? (
    <SettingsNavigation
      workspace={workspace}
      onNavigate={() => setOpen(false)}
    />
  ) : (
    appNavigation
  );
  return (
    <ToastProvider>
      <TeamKeysProvider keys={teamKeys}>
        <AgentShellProvider>
          <div
            className="cloud-shell"
            data-cloud-brand=""
            data-cloud-tint={
              workspace.organization.brand.tintedSidebar ? "" : undefined
            }
          >
            <BrandStyle
              identity={workspace.organization}
              scope=".cloud-shell[data-cloud-brand]"
            />
            <BrandFavicon identity={workspace.organization} />
            <a className="fleet-skip-link" href="#cloud-content">
              Skip to content
            </a>
            <aside className="cloud-sidebar">{navigation}</aside>
            <div className="cloud-workspace">
              <header className="cloud-topbar">
                <Sheet open={open} onOpenChange={setOpen}>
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
                    <div className="cloud-sidebar cloud-sidebar-mobile">
                      {navigation}
                    </div>
                  </SheetContent>
                </Sheet>
                <div className="cloud-breadcrumb" aria-label="Current location">
                  <span>{workspace.organization.name}</span>
                  {settingsLabel ? (
                    <>
                      <ChevronRight size={13} />
                      <span>Settings</span>
                      <ChevronRight size={13} />
                      <span>{settingsLabel}</span>
                    </>
                  ) : (
                    current && (
                      <>
                        <ChevronRight size={13} />
                        <span>{current.label}</span>
                      </>
                    )
                  )}
                </div>
                {section && help && (
                  <PageHelp
                    key={section.page.href}
                    page={section.page}
                    content={help}
                  />
                )}
                <QuickNavigation
                  access={sidebarAccess(workspace)}
                  views={views}
                  canCreate={writable && workspace.teams.length > 0}
                />
                {writable && workspace.teams.length > 0 && (
                  <Link
                    className="cloud-mobile-create"
                    href="/cloud/issues?new=1"
                    aria-label="New issue"
                  >
                    <SquarePen size={16} />
                  </Link>
                )}
              </header>
              <main id="cloud-content" tabIndex={-1} className="cloud-content">
                {section && !section.fullBleed && section.pages.length > 1 && (
                  <SectionNavigation section={section} />
                )}
                {children}
              </main>
              {holderCan(workspace.actor, "ai.chat") && <AgentStatusBar />}
            </div>
            {holderCan(workspace.actor, "ai.chat") && (
              <AgentPanel workspace={workspace} />
            )}
            {customizing && (
              <SidebarCustomizeDialog
                onOpenChange={setCustomizing}
                workspace={workspace}
                preferences={sidebar}
                onSaved={setSidebar}
              />
            )}
            <CloudStepUp />
          </div>
        </AgentShellProvider>
      </TeamKeysProvider>
    </ToastProvider>
  );
}
