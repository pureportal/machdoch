"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  ChevronDown,
  LogOut,
  Settings2,
  SlidersHorizontal,
  SquarePen,
  UserRound,
} from "lucide-react";
import type { ClientDevice } from "@/lib/client-access";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { CloudFavorite } from "@/lib/cloud-favorite-contract";
import type { SidebarPreferences } from "@/lib/cloud-sidebar-contract";
import { settingsHref } from "@/lib/settings-navigation";
import { Button } from "@/components/ui/button";
import { BrandMark } from "./brand-mark";
import { IntentLink } from "./intent-link";
import { useNewIssue } from "./new-issue";
import { PersonAvatar } from "./person-avatar";
import { PropertyMenu } from "./property-menu";
import { Sidebar } from "./sidebar";

export interface NavigationData {
  workspace: CloudWorkspace;
  unread: number;
  favorites: CloudFavorite[];
  triage: Record<string, number>;
  sidebar: SidebarPreferences;
  devices: ClientDevice[];
}

export function AppNavigation({
  workspace,
  unread,
  favorites,
  triage,
  sidebar,
  devices,
  signingOut,
  onCustomize,
  onSignOut,
  onNavigate,
}: NavigationData & {
  signingOut: boolean;
  onCustomize: () => void;
  onSignOut: () => void;
  onNavigate: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const newIssue = useNewIssue();
  const accountHref = settingsHref("profile");
  return (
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
              value: accountHref,
              label: "Account",
              icon: <UserRound size={14} />,
            },
          ]}
          onSelect={(value) => {
            onNavigate();
            if (value === "customize") onCustomize();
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
        {newIssue && (
          <Button
            size="icon"
            variant="ghost"
            className="cloud-sidebar-action"
            aria-label="New issue"
            aria-keyshortcuts="C"
            title="New issue"
            onClick={() => {
              onNavigate();
              newIssue();
            }}
          >
            <SquarePen size={15} />
          </Button>
        )}
      </div>
      <Sidebar
        workspace={workspace}
        unread={unread}
        favorites={favorites}
        triage={triage}
        preferences={sidebar}
        devices={devices}
        onNavigate={onNavigate}
        onCustomize={() => {
          onNavigate();
          onCustomize();
        }}
      />
      <div className="cloud-sidebar-footer">
        <IntentLink
          href={accountHref}
          onClick={onNavigate}
          className="cloud-account-link"
          aria-current={pathname === accountHref ? "page" : undefined}
        >
          <PersonAvatar
            name={workspace.actor.name}
            className="cloud-avatar-small"
          />
          <span>{workspace.actor.name}</span>
        </IntentLink>
        <Button
          size="icon"
          variant="ghost"
          className="cloud-sidebar-action"
          aria-label="Sign out"
          title="Sign out"
          disabled={signingOut}
          onClick={onSignOut}
        >
          <LogOut size={15} />
        </Button>
      </div>
    </>
  );
}
