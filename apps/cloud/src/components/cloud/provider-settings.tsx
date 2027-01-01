"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Cpu, Plus, SquareTerminal } from "lucide-react";
import {
  isCloudCliProvider,
  type CloudAiProvider,
  type CloudProviderSettings,
} from "@machdoch/fleet-protocol/cloud-providers";
import { StableText } from "@/components/stable-text";
import { providerLabels } from "@/lib/cloud-provider-presets";
import { Button } from "@/components/ui/button";
import { ProviderDialog } from "./provider-form";
import {
  CliLoginStatus,
  CliSignInDialog,
  useCliLogin,
} from "./provider-sign-in";
import { ProviderUsage } from "./provider-usage";
import { SettingsActions } from "./settings-page";

function ProviderRow({
  provider,
  editable,
  signInNow,
  onEdit,
  onSignInStarted,
}: {
  provider: CloudAiProvider;
  editable: boolean;
  signInNow: boolean;
  onEdit: () => void;
  onSignInStarted: () => void;
}) {
  const cli = isCloudCliProvider(provider.provider);
  const login = useCliLogin(cli ? `ai-provider-logins/${provider.id}` : null);
  const [signingIn, setSigningIn] = useState(false);
  const signedIn = login.login?.state === "signed_in";
  function openSignIn() {
    setSigningIn(true);
    if (login.login?.state !== "waiting") void login.start();
  }
  useEffect(() => {
    if (!signInNow) return;
    onSignInStarted();
    openSignIn();
  });
  const Icon = cli ? SquareTerminal : Cpu;
  const description = [
    providerLabels[provider.provider] !== provider.name &&
      providerLabels[provider.provider],
    provider.region?.toUpperCase(),
    provider.models.join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li aria-label={provider.name}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <strong>
          {provider.name}
          {!provider.enabled && (
            <span className="cloud-row-state">Disabled</span>
          )}
        </strong>
        <span>{description}</span>
        {cli && <CliLoginStatus login={login.login} />}
      </div>
      <div className="cloud-row-actions">
        {cli && (
          <Button
            size="sm"
            variant={signedIn ? "outline" : "default"}
            className={signedIn ? undefined : "border border-primary"}
            disabled={!editable || !login.login}
            onClick={openSignIn}
          >
            <StableText
              value={signedIn ? "Switch account" : "Sign in"}
              options={["Sign in", "Switch account"]}
            />
          </Button>
        )}
        <ProviderUsage providerId={provider.id} />
        <Button
          size="sm"
          variant="outline"
          disabled={!editable}
          aria-label={`Edit ${provider.name}`}
          onClick={onEdit}
        >
          Edit
        </Button>
      </div>
      {signingIn && (
        <CliSignInDialog
          providerName={provider.name}
          state={login}
          onClose={() => {
            setSigningIn(false);
            void login.refresh();
          }}
        />
      )}
    </li>
  );
}

export function AiProviderSettings({
  settings,
}: {
  settings: CloudProviderSettings;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<CloudAiProvider | "new" | null>(null);
  const [signInId, setSignInId] = useState<string | null>(null);
  const editable = settings.credentialStorageAvailable;
  return (
    <section className="cloud-settings-section" aria-label="Providers">
      <SettingsActions>
        <Button
          data-create=""
          disabled={!editable}
          onClick={() => setEditing("new")}
        >
          <Plus />
          Add provider
        </Button>
      </SettingsActions>
      {!editable && (
        <p role="status" className="cloud-error">
          Credential storage is not configured. Contact your administrator.
        </p>
      )}
      {!settings.providers.length && (
        <p className="cloud-settings-empty">No AI providers yet.</p>
      )}
      <ul className="cloud-member-list">
        {settings.providers.map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            editable={editable}
            signInNow={provider.id === signInId}
            onEdit={() => setEditing(provider)}
            onSignInStarted={() => setSignInId(null)}
          />
        ))}
      </ul>
      {editing && (
        <ProviderDialog
          provider={editing === "new" ? null : editing}
          cliAvailable={settings.cliAvailable}
          onClose={() => setEditing(null)}
          onSaved={(id, signIn) => {
            setEditing(null);
            if (editing === "new" && signIn) setSignInId(id);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
