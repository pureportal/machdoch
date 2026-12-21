"use client";

import {
  AuthActionPage,
  AuthThemeProvider,
  OrganizationConnectedApps,
  OrganizationSsoSettings,
  SecuritySettings,
  SetupScreen,
  SignInScreen,
  SignInSettingsPanel,
  StepUpDialog,
  type AuthTokens,
  type LegalLinks,
  type Methods,
} from "@pureportal/auth-react";
import { useEffect, useState } from "react";
import { cloudOrganizationRoles } from "@/lib/cloud-organization-roles";
import { handleStepUp } from "@/api/step-up";

const legal: LegalLinks = {
  terms: "https://account.pureportal.io/legal/terms",
  privacy: "https://account.pureportal.io/legal/privacy",
  imprint: "https://account.pureportal.io/legal/imprint",
};
const tokens: AuthTokens = {
  accent: "var(--primary)",
  foreground: "var(--foreground)",
  background: "var(--card)",
  radius: "10px",
  fontFamily: "inherit",
};

export function CloudAuth({ children }: { children: React.ReactNode }) {
  return (
    <AuthThemeProvider light={tokens} dark={tokens}>
      {children}
    </AuthThemeProvider>
  );
}

export function CloudSignIn({ returnTo }: { returnTo: string }) {
  return (
    <CloudAuth>
      <SignInScreen
        legal={legal}
        returnTo={returnTo}
        onSignedIn={() => location.assign(returnTo)}
      />
    </CloudAuth>
  );
}

export function CloudSignInAction() {
  return (
    <CloudAuth>
      <AuthActionPage
        signInUrl="/cloud/sign-in"
        securityUrl="/cloud/security"
        legal={legal}
        onSignedIn={(destination) => location.assign(destination)}
      />
    </CloudAuth>
  );
}

export function CloudSetup() {
  return (
    <CloudAuth>
      <SetupScreen onSignedIn={() => location.assign("/cloud")} />
    </CloudAuth>
  );
}

export function CloudSecurity() {
  return (
    <CloudAuth>
      <SecuritySettings
        onSignedOut={() => location.assign("/cloud/sign-in")}
        deletionBlocked={() =>
          "An administrator must remove you from the organization first."
        }
      />
    </CloudAuth>
  );
}

export function CloudSignInSettings() {
  return (
    <CloudAuth>
      <SignInSettingsPanel embedded />
    </CloudAuth>
  );
}

export function CloudStepUp() {
  const [pending, setPending] = useState<{
    methods: Methods;
    resolve: (verified: boolean) => void;
  }>();
  useEffect(() => {
    handleStepUp(
      (methods) =>
        new Promise((resolve) =>
          setPending({ methods: methods as Methods, resolve }),
        ),
    );
    return () => handleStepUp(null);
  }, []);
  if (!pending) return null;
  const finish = (verified: boolean) => {
    setPending(undefined);
    pending.resolve(verified);
  };
  return (
    <CloudAuth>
      <StepUpDialog
        methods={pending.methods}
        onVerified={() => finish(true)}
        onCancel={() => finish(false)}
      />
    </CloudAuth>
  );
}

export function CloudOrganizationAccess({
  organizationId,
}: {
  organizationId: string;
}) {
  return (
    <CloudAuth>
      <OrganizationSsoSettings
        organizationId={organizationId}
        roles={[...cloudOrganizationRoles]}
        securityUrl="/cloud/settings/security"
        sections={["connections", "domains", "policy", "invitations", "audit"]}
      />
    </CloudAuth>
  );
}

export function CloudOrganizationConnectedApps({
  organizationId,
}: {
  organizationId: string;
}) {
  return (
    <CloudAuth>
      <OrganizationConnectedApps
        organizationId={organizationId}
        securityUrl="/cloud/settings/security"
      />
    </CloudAuth>
  );
}
