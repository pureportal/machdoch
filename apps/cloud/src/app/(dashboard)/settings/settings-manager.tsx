"use client";

import { Settings2 } from "lucide-react";
import { useCallback, useReducer, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/confirm-button";
import { api, jsonBody } from "@machdoch/product-ui/fleet-api";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { PageHeader } from "@/components/cloud/page-header";
import { SearchField } from "@/components/cloud/search-field";
import { LoadPanel } from "@/components/load-panel";
import { StableText } from "@/components/stable-text";
import { cn } from "@/lib/utils";
import { CreateProfile } from "./create-profile";
import { ProfileEditor } from "./profile-editor";
import { ProposalsQueue } from "./proposals-queue";
import { profileDraftsReducer } from "./profile-drafts";
import type { SettingsProfile } from "./types";
import { useSettingsProfiles } from "./use-settings-profiles";

export function SettingsManager({
  initialDeliveryEnabled,
}: {
  initialDeliveryEnabled: boolean;
}): React.ReactElement {
  const [deliveryEnabled, setDeliveryEnabled] = useState(
    initialDeliveryEnabled,
  );
  const [drafts, dispatchDraft] = useReducer(profileDraftsReducer, {});
  const onLoaded = useCallback((profile: SettingsProfile) => {
    dispatchDraft({ type: "loaded", profile });
  }, []);
  const onDeleted = useCallback((profileId: string) => {
    dispatchDraft({ type: "deleted", profileId });
  }, []);
  const state = useSettingsProfiles({ onLoaded, onDeleted });
  const generalDraft = state.profile
    ? drafts[state.profile.profileId]
    : undefined;
  const [pending, setPending] = useState(false);
  const [query, setQuery] = useState("");
  const profiles = state.profiles.filter((profile) =>
    profile.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <section className="grid min-w-0 gap-4">
      <PageHeader title="Profiles" className="mb-0">
        <ConfirmButton
          destructive={false}
          trigger={
            <Button variant="outline">
              <StableText
                value={
                  deliveryEnabled
                    ? "Pause profile delivery"
                    : "Enable profile delivery"
                }
                options={["Pause profile delivery", "Enable profile delivery"]}
              />
            </Button>
          }
          title={
            deliveryEnabled
              ? "Pause profile delivery?"
              : "Enable profile delivery?"
          }
          description={
            deliveryEnabled
              ? "Linked clients will restore their local settings."
              : "Assigned profiles will apply to linked clients."
          }
          actionLabel={deliveryEnabled ? "Pause delivery" : "Enable delivery"}
          onConfirm={async () => {
            const result = await api<{ enabled: boolean }>(
              "/api/settings/delivery",
              { method: "PUT", body: jsonBody({ enabled: !deliveryEnabled }) },
            );
            setDeliveryEnabled(result.enabled);
          }}
        />
        <CreateProfile
          disabled={!state.catalog || state.loading || pending}
          onCreated={state.acceptProfile}
        />
      </PageHeader>
      <div
        className={cn(
          "grid min-w-0 items-start gap-5",
          (state.loading || state.profiles.length > 0) &&
            "xl:grid-cols-[200px_minmax(0,1fr)]",
        )}
      >
        {!state.profiles.length ? (
          !state.loading &&
          !state.error && (
            <div className="cloud-empty">
              <Settings2 aria-hidden="true" />
              <p>No profiles yet.</p>
            </div>
          )
        ) : (
          <>
            <Select
              className="xl:hidden"
              aria-label="Profile"
              value={state.selectedId ?? ""}
              disabled={pending}
              onChange={(event) => void state.selectProfile(event.target.value)}
            >
              {state.profiles.map((profile) => (
                <option key={profile.profileId} value={profile.profileId}>
                  {profile.name}
                </option>
              ))}
            </Select>
            <Card className="hidden h-fit min-w-0 p-2 xl:sticky xl:top-6 xl:block">
              <div className="grid gap-3 px-2 pb-3 pt-2">
                <h2 className="text-sm font-semibold">Profiles</h2>
                {state.profiles.length > 5 ? (
                  <SearchField
                    label="Search profiles"
                    value={query}
                    onChange={setQuery}
                  />
                ) : null}
              </div>
              <div
                className="grid max-h-[70dvh] gap-1 overflow-y-auto overscroll-contain"
                aria-label="Profiles"
              >
                {profiles.map((item) => (
                  <button
                    key={item.profileId}
                    type="button"
                    disabled={pending}
                    aria-pressed={state.selectedId === item.profileId}
                    className={cn(
                      "min-w-0 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted disabled:opacity-50",
                      state.selectedId === item.profileId &&
                        "bg-primary/10 text-primary",
                    )}
                    onClick={() => {
                      if (state.selectedId !== item.profileId)
                        void state.selectProfile(item.profileId);
                    }}
                  >
                    <span
                      className="block truncate text-sm font-medium"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                  </button>
                ))}
                {profiles.length === 0 ? (
                  <p
                    className="p-3 text-sm text-muted-foreground"
                    role="status"
                  >
                    No matching profiles.
                  </p>
                ) : null}
              </div>
            </Card>
          </>
        )}
        {state.loading || state.error ? (
          <LoadPanel
            className="min-h-[70dvh] xl:col-start-2"
            label="Loading settings…"
            error={state.error}
            onRetry={() => void state.retry()}
          />
        ) : null}
        {state.profile && state.catalog && generalDraft ? (
          <ProfileEditor
            key={state.profile.profileId}
            profile={state.profile}
            generalDraft={generalDraft}
            onGeneralChange={(draft, values) =>
              dispatchDraft({ type: "changed", draft, values })
            }
            onGeneralSaved={(profile) =>
              dispatchDraft({ type: "saved", profile })
            }
            onReloaded={(profile) =>
              dispatchDraft({ type: "reloaded", profile })
            }
            catalog={state.catalog}
            profiles={state.profiles}
            onProfile={state.acceptProfile}
            onPendingChange={setPending}
            onDelete={state.deleteProfile}
          />
        ) : null}
      </div>
      <ProposalsQueue
        profiles={state.profiles}
        disabled={pending || state.loading}
        onProfile={state.receiveProfile}
      />
    </section>
  );
}
