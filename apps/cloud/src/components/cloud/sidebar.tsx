"use client";

import { usePathname } from "next/navigation";
import {
  CalendarRange,
  CircleDot,
  Ellipsis,
  FolderKanban,
  Layers2,
  Monitor,
  Settings2,
  type LucideIcon,
} from "lucide-react";
import type { ClientDevice } from "@/lib/client-access";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import {
  favoriteHref,
  type CloudFavorite,
  type FavoriteKind,
} from "@/lib/cloud-favorite-contract";
import {
  resolveSidebar,
  type SidebarPreferences,
} from "@/lib/cloud-sidebar-contract";
import { IntentLink } from "./intent-link";
import { moveWithin } from "./keyboard/page-focus";
import { navigationItem, sidebarAccess } from "./navigation";
import { Section, SidebarLink, useCollapsed } from "./sidebar-parts";
import { SidebarTeams } from "./sidebar-teams";

const visibleDevices = 6;
const favoriteIcons: Record<FavoriteKind, LucideIcon> = {
  issue: CircleDot,
  project: FolderKanban,
  cycle: CalendarRange,
  view: Layers2,
};

export function Sidebar({
  workspace,
  unread,
  favorites,
  triage,
  preferences,
  devices,
  onNavigate,
  onCustomize,
}: {
  workspace: CloudWorkspace;
  unread: number;
  favorites: CloudFavorite[];
  triage: Record<string, number>;
  preferences: SidebarPreferences;
  devices: ClientDevice[];
  onNavigate: () => void;
  onCustomize: () => void;
}) {
  const pathname = usePathname();
  const sections = useCollapsed();
  const access = sidebarAccess(workspace);
  const sidebar = resolveSidebar(preferences, access);
  const teams = workspace.teams.filter(
    (team) => !sidebar.hiddenTeamIds.has(team.id),
  );
  const link = (item: (typeof sidebar.top)[number]) => (
    <SidebarLink
      key={item.id}
      item={navigationItem(item, access)}
      count={item.id === "inbox" ? unread : 0}
      countLabel="unread"
      onNavigate={onNavigate}
    />
  );
  return (
    <nav
      aria-label="Cloud navigation"
      className="cloud-navigation-groups"
      onKeyDown={moveWithin}
    >
      {sidebar.top.length > 0 && (
        <div className="cloud-navigation-group">{sidebar.top.map(link)}</div>
      )}
      <Section
        label="Workspace"
        open={sections.isOpen("workspace")}
        onToggle={() => sections.toggle("workspace")}
      >
        {sidebar.workspace.map(link)}
        <button
          type="button"
          className="cloud-navigation-more"
          aria-expanded={sections.isOpen("more", false)}
          onClick={() => sections.toggle("more")}
        >
          <Ellipsis size={15} strokeWidth={1.7} />
          <span>More</span>
        </button>
        {sections.isOpen("more", false) && (
          <div className="cloud-navigation-nested">
            {sidebar.more.map(link)}
            <button
              type="button"
              className="cloud-navigation-more"
              onClick={onCustomize}
            >
              <Settings2 size={15} strokeWidth={1.7} />
              <span>Customize sidebar</span>
            </button>
          </div>
        )}
      </Section>
      {sidebar.sections.favorites && favorites.length > 0 && (
        <Section
          label="Favorites"
          open={sections.isOpen("favorites")}
          onToggle={() => sections.toggle("favorites")}
        >
          {favorites.map((favorite) => {
            const href = favoriteHref(favorite);
            const Icon = favoriteIcons[favorite.kind];
            return (
              <IntentLink
                key={`${favorite.kind}:${favorite.id}`}
                href={href}
                onClick={onNavigate}
                aria-current={pathname === href ? "page" : undefined}
              >
                <Icon size={15} strokeWidth={1.7} />
                <span>{favorite.label}</span>
              </IntentLink>
            );
          })}
        </Section>
      )}
      {sidebar.sections.devices && devices.length > 0 && (
        <Section
          label="Clients"
          open={sections.isOpen("devices")}
          onToggle={() => sections.toggle("devices")}
        >
          {devices.slice(0, visibleDevices).map((device) => {
            const href = `/instances/${encodeURIComponent(device.instanceId)}`;
            return (
              <IntentLink
                key={device.instanceId}
                href={href}
                onClick={onNavigate}
                aria-label={`${device.displayName}, ${device.status}`}
                aria-current={
                  pathname === href || pathname.startsWith(`${href}/`)
                    ? "page"
                    : undefined
                }
              >
                <span
                  className="cloud-device-status"
                  data-status={device.status}
                  aria-hidden="true"
                />
                <span>{device.displayName}</span>
              </IntentLink>
            );
          })}
          {devices.length > visibleDevices && (
            <IntentLink href="/instances" onClick={onNavigate}>
              <Monitor size={15} strokeWidth={1.7} />
              <span>All clients</span>
              <span className="cloud-navigation-badge">{devices.length}</span>
            </IntentLink>
          )}
        </Section>
      )}
      {sidebar.sections.teams && teams.length > 0 && (
        <Section
          label="Your teams"
          open={sections.isOpen("teams")}
          onToggle={() => sections.toggle("teams")}
        >
          <SidebarTeams
            teams={teams}
            workspace={workspace}
            triage={triage}
            sections={sections}
            onNavigate={onNavigate}
          />
        </Section>
      )}
    </nav>
  );
}
