"use client";

import { Trash2, RotateCcw } from "lucide-react";
import { Tabs } from "radix-ui";
import { useRef, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { api, ApiError, jsonBody } from "@machdoch/product-ui/fleet-api";
import { FormMessage } from "@/components/form-message";
import { AssignmentsEditor } from "./assignments-editor";
import { EnrollmentSettingsEditor } from "./enrollment-settings-editor";
import { ContextPacksEditor } from "./context-packs-editor";
import { HistoryEditor } from "./history-editor";
import { InstructionsEditor } from "./instructions-editor";
import { McpServersEditor } from "./mcp-servers-editor";
import { ProfileGeneral } from "./profile-general";
import {
  prepareGeneralProfileSave,
  receiveProfileResponse,
} from "./profile-drafts";
import type {
  ProfileGeneralDraft,
  ProfileGeneralValues,
} from "./profile-drafts";
import { PromptsEditor } from "./prompts-editor";
import { SecretsEditor } from "./secrets-editor";
import type {
  ManagedSettingsDocument,
  SettingsCatalog,
  SettingsProfile,
  SettingsProfileSummary,
} from "./types";

export type UpdateProfile = (path: string, init: RequestInit) => Promise<void>;

const tabs = [
  ["general", "General"],
  ["instructions", "Instructions"],
  ["packs", "Context packs"],
  ["prompts", "Prompts"],
  ["mcp", "MCP servers"],
  ["secrets", "Secrets"],
  ["instances", "Instances"],
  ["device-settings", "Device settings"],
  ["history", "History"],
] as const;

export function ProfileEditor({
  profile,
  generalDraft,
  onGeneralChange,
  onGeneralSaved,
  onReloaded,
  catalog,
  profiles,
  onProfile,
  onPendingChange,
  onDelete,
}: {
  profile: SettingsProfile;
  generalDraft: ProfileGeneralDraft;
  onGeneralChange: (
    draft: ProfileGeneralDraft,
    values: ProfileGeneralValues,
  ) => void;
  onGeneralSaved: (profile: SettingsProfile) => void;
  onReloaded: (profile: SettingsProfile) => void;
  catalog: SettingsCatalog;
  profiles: SettingsProfileSummary[];
  onProfile: (profile: SettingsProfile) => void;
  onPendingChange: (pending: boolean) => void;
  onDelete: () => Promise<void>;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [section, setSection] = useState("general");
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const path = `/api/settings/profiles/${encodeURIComponent(profile.profileId)}`;
  const needsReload =
    conflict || generalDraft.baseRevision !== profile.revision;
  const update = async (
    url: string,
    init: RequestInit,
    onAccepted?: (profile: SettingsProfile) => void,
  ): Promise<void> => {
    if (submitting.current)
      throw new Error("Wait for the current save to finish.");
    if (conflict) throw new Error("Reload the profile before saving again.");
    submitting.current = true;
    setPending(true);
    onPendingChange(true);
    try {
      await receiveProfileResponse(
        api<{ profile: SettingsProfile }>(url, init),
        onProfile,
        onAccepted,
      );
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409)
        setConflict(true);
      throw reason;
    } finally {
      submitting.current = false;
      setPending(false);
      onPendingChange(false);
    }
  };
  const save = (document: ManagedSettingsDocument, changeSummary: string) =>
    update(path, {
      method: "PUT",
      body: jsonBody({
        expectedRevision: profile.revision,
        name: profile.name,
        description: profile.description,
        document,
        changeSummary,
      }),
    });
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2
            ref={heading}
            tabIndex={-1}
            className="break-words font-semibold [overflow-wrap:anywhere]"
          >
            {profile.name}
          </h2>
          {needsReload ? (
            <FormMessage className="max-sm:min-h-[2lh]">
              This profile changed. Reload it before saving.
            </FormMessage>
          ) : (
            <p className="text-xs leading-[18px] text-muted-foreground max-sm:min-h-[2lh]">
              Revision {profile.revision}
            </p>
          )}
        </div>
        {needsReload ? (
          <ConfirmButton
            destructive={false}
            trigger={
              <Button variant="outline" disabled={pending}>
                <RotateCcw />
                <span className="max-sm:sr-only">Reload profile</span>
              </Button>
            }
            title="Reload profile?"
            description="Unsaved changes in this profile will be discarded."
            actionLabel="Reload profile"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              heading.current?.focus();
            }}
            onConfirm={async () => {
              if (submitting.current)
                throw new Error("Wait for the current save to finish.");
              submitting.current = true;
              setPending(true);
              onPendingChange(true);
              try {
                await receiveProfileResponse(
                  api<{ profile: SettingsProfile }>(path),
                  onProfile,
                  onReloaded,
                );
                setConflict(false);
                setReloadCount((value) => value + 1);
              } finally {
                submitting.current = false;
                setPending(false);
                onPendingChange(false);
              }
            }}
          />
        ) : null}
        <ConfirmButton
          trigger={
            <Button
              disabled={pending}
              variant="ghost"
              size="icon"
              aria-label={`Delete ${profile.name}`}
            >
              <Trash2 />
            </Button>
          }
          title={`Delete ${profile.name}?`}
          description="Devices it is assigned to stop receiving its settings. Other profiles assigned to them keep applying."
          actionLabel="Delete profile"
          onConfirm={async () => {
            onPendingChange(true);
            try {
              await onDelete();
            } finally {
              onPendingChange(false);
            }
          }}
        />
      </div>
      <Tabs.Root key={reloadCount} value={section} onValueChange={setSection}>
        <div className="border-b p-4 sm:hidden">
          <Select
            aria-label="Profile section"
            value={section}
            disabled={pending}
            onChange={(event) => setSection(event.target.value)}
          >
            {tabs.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <Tabs.List
          aria-label="Profile settings"
          className="hidden overflow-x-auto border-b border-border px-3 sm:flex"
        >
          {tabs.map(([id, label]) => (
            <Tabs.Trigger
              key={id}
              value={id}
              disabled={pending}
              className="min-h-12 shrink-0 cursor-pointer border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted-foreground outline-offset-[-3px] hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary disabled:opacity-50"
              onFocus={(event) =>
                event.currentTarget.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                })
              }
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <div className="p-4 sm:p-6">
          <Tabs.Content value="general">
            <ProfileGeneral
              draft={generalDraft}
              disabled={pending || needsReload}
              legacyPolicy={!profile.document.policy}
              onChange={(values) => onGeneralChange(generalDraft, values)}
              onSave={() =>
                update(
                  path,
                  {
                    method: "PUT",
                    body: jsonBody(
                      prepareGeneralProfileSave(profile, generalDraft),
                    ),
                  },
                  onGeneralSaved,
                )
              }
            />
          </Tabs.Content>
          <Tabs.Content value="instructions">
            <InstructionsEditor profile={profile} onSave={save} />
          </Tabs.Content>
          <Tabs.Content value="packs">
            <ContextPacksEditor profile={profile} onSave={save} />
          </Tabs.Content>
          <Tabs.Content value="prompts">
            <PromptsEditor profile={profile} onSave={save} />
          </Tabs.Content>
          <Tabs.Content value="mcp">
            <McpServersEditor
              profile={profile}
              catalog={catalog}
              onSave={save}
            />
          </Tabs.Content>
          <Tabs.Content value="secrets">
            <fieldset disabled={pending} className="min-w-0">
              <SecretsEditor
                profile={profile}
                catalog={catalog}
                onUpdate={update}
                onSave={save}
              />
            </fieldset>
          </Tabs.Content>
          <Tabs.Content value="instances">
            <AssignmentsEditor
              profiles={profiles}
              maximumLayers={catalog.maximumLayers}
              onPendingChange={(value) => {
                setPending(value);
                onPendingChange(value);
              }}
            />
          </Tabs.Content>
          <Tabs.Content value="history">
            <HistoryEditor profile={profile} onUpdate={update} />
          </Tabs.Content>
          <Tabs.Content value="device-settings">
            <EnrollmentSettingsEditor
              profile={profile}
              disabled={pending || needsReload}
              onSave={save}
            />
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </Card>
  );
}
