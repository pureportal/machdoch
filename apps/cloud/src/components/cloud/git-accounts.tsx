"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ExternalLink } from "lucide-react";
import type { GitAccount, GitAccounts } from "@/lib/cloud-git-contract";
import {
  defaultGitApiUrls,
  gitProviderLabels,
  gitProviders,
  gitTokenUrl,
  type GitProvider,
} from "@/lib/git-providers";
import { ConfirmButton } from "@/components/confirm-button";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, call, ifMatch } from "@/api/client";
import { formText } from "./api-client";
import { useToast } from "./toast";
import { RelativeTime } from "./relative-time";
import { CliSignInDialog, useCliLogin } from "./provider-sign-in";

function AccountSection({
  provider,
  account,
  apiUrl,
  oauth,
  available,
  onChanged,
}: {
  provider: GitProvider;
  account: GitAccount | undefined;
  apiUrl: string | undefined;
  oauth: boolean;
  available: boolean;
  onChanged: () => Promise<void>;
}) {
  const label = gitProviderLabels[provider];
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [deviceSigningIn, setDeviceSigningIn] = useState(false);
  const deviceSignIn =
    provider === "github" &&
    !oauth &&
    (apiUrl ?? defaultGitApiUrls.github) === defaultGitApiUrls.github;
  const device = useCliLogin(
    deviceSignIn ? "git/accounts/github/sign-in" : null,
  );
  const heading = `${provider}-account-heading`;
  const mismatched = account && apiUrl && account.apiUrl !== apiUrl;
  const [tokenApiUrl, setTokenApiUrl] = useState(
    apiUrl ?? account?.apiUrl ?? defaultGitApiUrls[provider],
  );
  const tokenUrl = gitTokenUrl(provider, tokenApiUrl, "account");
  return (
    <section className="cloud-settings-section" aria-labelledby={heading}>
      <header>
        <h2 id={heading}>{label}</h2>
        <div className="flex flex-wrap gap-2">
          {oauth && (
            <Button
              variant={account ? "outline" : "default"}
              disabled={!available || signingIn}
              aria-busy={signingIn}
              onClick={() => {
                setSigningIn(true);
                void call(
                  api.POST("/git-accounts/{provider}/authorize", {
                    params: { path: { provider } },
                  }),
                )
                  .then((result) => location.assign(result.url))
                  .catch((reason: Error) => {
                    toast(reason.message, "error");
                    setSigningIn(false);
                  });
              }}
            >
              {account ? "Sign in again" : `Sign in with ${label}`}
            </Button>
          )}
          {deviceSignIn && (
            <Button
              variant={account ? "outline" : "default"}
              disabled={!available}
              onClick={() => {
                setDeviceSigningIn(true);
                if (device.login?.state !== "waiting") void device.start();
              }}
            >
              {account ? "Sign in again" : `Sign in with ${label}`}
            </Button>
          )}
          <Button
            variant={oauth || deviceSignIn ? "ghost" : "outline"}
            disabled={!available}
            onClick={() => setEditing(true)}
          >
            {oauth || deviceSignIn
              ? "Use a token"
              : account
                ? "Replace token"
                : `Connect ${label}`}
          </Button>
        </div>
      </header>
      {deviceSigningIn && (
        <CliSignInDialog
          providerName={label}
          state={device}
          onClose={() => {
            setDeviceSigningIn(false);
            if (device.login?.state === "signed_in") void onChanged();
          }}
        />
      )}
      {account && (
        <>
          <dl className="cloud-mimorii-status">
            <div>
              <dt>Account</dt>
              <dd>{account.login}</dd>
            </div>
            {account.apiUrl !== defaultGitApiUrls[provider] && (
              <div>
                <dt>API address</dt>
                <dd>{account.apiUrl}</dd>
              </div>
            )}
            <div>
              <dt>Last used</dt>
              <dd>
                {account.lastUsedAt ? (
                  <RelativeTime value={account.lastUsedAt} />
                ) : (
                  "Not yet"
                )}
              </dd>
            </div>
          </dl>
          {mismatched && (
            <p role="alert" className="cloud-error">
              Your organization uses {apiUrl}. Connect an account there to act
              as yourself.
            </p>
          )}
          {account.lastError && (
            <p role="alert" className="cloud-error">
              {account.lastError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <ConfirmButton
              trigger={<Button variant="ghost">Disconnect</Button>}
              title={`Disconnect ${label}`}
              description={`Pull request actions, agent tasks and automations you own stop acting on ${label} until you connect again.`}
              actionLabel="Disconnect"
              onConfirm={async () => {
                await call(
                  api.DELETE("/git-accounts/{provider}", {
                    params: { path: { provider } },
                    headers: ifMatch(account.revision),
                  }),
                );
                await onChanged();
              }}
            />
          </div>
        </>
      )}
      <FormDialog
        title={`Connect ${label}`}
        submitLabel="Connect"
        open={editing}
        onOpenChange={setEditing}
        onSubmit={async (form) => {
          await call(
            api.POST("/git-accounts", {
              body: {
                provider,
                apiUrl: formText(form, "apiUrl"),
                token: formText(form, "token"),
              },
            }),
          );
          await onChanged();
        }}
      >
        {apiUrl ? (
          <input type="hidden" name="apiUrl" value={apiUrl} />
        ) : (
          <Field label="API address" htmlFor={`${provider}-account-api-url`}>
            <Input
              id={`${provider}-account-api-url`}
              name="apiUrl"
              type="url"
              required
              maxLength={300}
              value={tokenApiUrl}
              onChange={(event) => setTokenApiUrl(event.target.value)}
            />
          </Field>
        )}
        <Field
          label="Personal access token"
          htmlFor={`${provider}-account-token`}
        >
          <Input
            id={`${provider}-account-token`}
            name="token"
            type="password"
            required
            minLength={20}
            maxLength={400}
            autoComplete="off"
            spellCheck={false}
          />
          {tokenUrl && (
            <a
              className="cloud-git-token-link"
              href={tokenUrl}
              target="_blank"
              rel="noreferrer"
            >
              Create a token on {label}
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </Field>
      </FormDialog>
    </section>
  );
}

const signInErrors: Record<string, string> = {
  denied: "Sign-in was canceled.",
  expired: "The sign-in expired. Try again.",
  taken: "That account is already connected by another member.",
  failed: "Sign-in failed. Try again.",
};

export function GitAccountSettings({ canManage }: { canManage: boolean }) {
  const signInError = signInErrors[useSearchParams().get("gitError") ?? ""];
  const [data, setData] = useState<GitAccounts | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    const value = await call(api.GET("/git-accounts", { signal }));
    if (!signal?.aborted) setData(value);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch((reason: Error) => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [load]);
  if (error)
    return (
      <p role="alert" className="cloud-error">
        {error}
      </p>
    );
  if (!data) return null;
  const providers = gitProviders.filter(
    (provider) => data.connections[provider] || data.accounts[provider],
  );
  if (!providers.length)
    return (
      <section className="cloud-settings-section">
        <header>
          <h2>Git</h2>
          {canManage && (
            <Button asChild>
              <Link href="/cloud/settings/integrations?connect=github">
                Connect GitHub
              </Link>
            </Button>
          )}
        </header>
        <p>Your organization has no Git connection.</p>
      </section>
    );
  return (
    <>
      {signInError && (
        <p role="alert" className="cloud-error">
          {signInError}
        </p>
      )}
      {providers.map((provider) => (
        <AccountSection
          key={provider}
          provider={provider}
          account={data.accounts[provider]}
          apiUrl={data.connections[provider]?.apiUrl}
          oauth={data.connections[provider]?.oauth ?? false}
          available={data.credentialStorageAvailable}
          onChanged={() => load()}
        />
      ))}
    </>
  );
}
