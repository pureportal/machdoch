"use client";

import { createAuthClient } from "@pureportal/auth-react";
import { useProductViewport } from "@machdoch/product-ui/responsive-layout";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { holderCan } from "@/lib/cloud-permissions";
import { resolveSidebar } from "@/lib/cloud-sidebar-contract";
import type { SavedView } from "@/lib/cloud-view-contract";
import { AgentPanelHost } from "./agent/agent-panel-host";
import { AgentShellProvider } from "./agent/agent-shell";
import { AgentStatusBar } from "./agent/agent-status-bar";
import { AppNavigation, type NavigationData } from "./app-navigation";
import { BrandFavicon, BrandStyle } from "./brand-theme";
import { CloudStepUp } from "./cloud-auth";
import { contentId } from "./keyboard/page-focus";
import { ShellShortcuts } from "./keyboard/shell-shortcuts";
import { ShortcutProvider } from "./keyboard/shortcut-provider";
import { navigationSection, sidebarAccess } from "./navigation";
import { NewIssueProvider } from "./new-issue";
import { SectionProvider } from "./page-header";
import { SettingsNavigation } from "./settings-navigation";
import { TeamKeysProvider } from "./team-keys";
import { ToastProvider, useToast } from "./toast";
import { Topbar } from "./topbar";
import { useClientDevices } from "./use-client-devices";
import {
  useFavorites,
  useTriageCounts,
  useUnreadCount,
} from "./use-shell-data";
import { useSettingsReturn } from "./use-settings-return";

const SidebarCustomizeDialog = dynamic(
  () =>
    import("./sidebar-customize-dialog").then(
      (module) => module.SidebarCustomizeDialog,
    ),
  { ssr: false },
);

type CloudShellProps = NavigationData & {
  views: SavedView[];
  children: ReactNode;
};

export function CloudShell(props: CloudShellProps) {
  const { workspace } = props;
  const teamKeys = useMemo(
    () => workspace.teams.map((team) => team.key),
    [workspace.teams],
  );
  return (
    <ToastProvider>
      <ShortcutProvider>
        <TeamKeysProvider keys={teamKeys}>
          <AgentShellProvider>
            <NewIssueProvider workspace={workspace}>
              <ShellLayout {...props} />
            </NewIssueProvider>
          </AgentShellProvider>
        </TeamKeysProvider>
      </ShortcutProvider>
    </ToastProvider>
  );
}

function ShellLayout({
  workspace,
  unread: initialUnread,
  views,
  favorites: initialFavorites,
  triage: initialTriage,
  sidebar: initialSidebar,
  devices: initialDevices,
  children,
}: CloudShellProps) {
  const pathname = usePathname();
  const inSettings = pathname.startsWith("/cloud/settings");
  const search = useSearchParams();
  const toast = useToast();
  const unread = useUnreadCount(initialUnread);
  const favorites = useFavorites(initialFavorites);
  const triage = useTriageCounts(initialTriage);
  const [sidebar, setSidebar] = useState(initialSidebar);
  const access = sidebarAccess(workspace);
  const devices = useClientDevices(
    resolveSidebar(sidebar, access).sections.devices,
    initialDevices,
  );
  const [customizing, setCustomizing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const settingsReturn = useSettingsReturn();
  useProductViewport();
  const section = inSettings
    ? null
    : navigationSection(access, pathname, new URLSearchParams(search));
  const canChat = holderCan(workspace.actor, "ai.chat");
  const closeMenu = () => setMenuOpen(false);

  function signOut() {
    setSigningOut(true);
    void createAuthClient()
      .signOut()
      .then(() => location.assign("/cloud/sign-in"))
      .catch((reason: Error) => {
        toast(reason.message, "error");
        setSigningOut(false);
      });
  }

  const navigation = inSettings ? (
    <SettingsNavigation
      workspace={workspace}
      returnHref={settingsReturn}
      onNavigate={closeMenu}
    />
  ) : (
    <AppNavigation
      workspace={workspace}
      unread={unread}
      favorites={favorites}
      triage={triage}
      sidebar={sidebar}
      devices={devices}
      signingOut={signingOut}
      onCustomize={() => setCustomizing(true)}
      onSignOut={signOut}
      onNavigate={closeMenu}
    />
  );

  return (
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
      <ShellShortcuts access={access} />
      <a className="fleet-skip-link" href={`#${contentId}`}>
        Skip to content
      </a>
      <aside className="cloud-sidebar">{navigation}</aside>
      <div className="cloud-workspace">
        <Topbar
          workspace={workspace}
          views={views}
          section={section}
          navigation={navigation}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
          onSignOut={signOut}
        />
        <SectionProvider section={section}>
          <main id={contentId} tabIndex={-1} className="cloud-content">
            {children}
          </main>
        </SectionProvider>
        {canChat && <AgentStatusBar />}
      </div>
      {canChat && <AgentPanelHost workspace={workspace} />}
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
  );
}
