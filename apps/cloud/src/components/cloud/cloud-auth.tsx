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
  type Locale,
  type Methods,
} from "@pureportal/auth-react";
import { useBrowserAppearance } from "@machdoch/product-ui";
import { useEffect, useState } from "react";
import { cloudOrganizationRoles } from "@/lib/cloud-organization-roles";
import { handleStepUp } from "@/api/step-up";
import { useAnalyticsConfig } from "@/components/usage-analytics";

const privacyDetails = {
  en: "We store the projects, issues, documents, chats and files you create, the devices you connect and an activity log. Members of your organization can see them depending on their role. If you use AI features, your input goes to the AI provider your organization has set up.",
  de: "Wir speichern die Projekte, Aufgaben, Dokumente, Chats und Dateien, die du erstellst, die Geräte, die du verbindest, und ein Aktivitätsprotokoll. Mitglieder deiner Organisation können sie je nach Rolle sehen. Wenn du KI-Funktionen nutzt, gehen deine Eingaben an den KI-Anbieter, den deine Organisation eingerichtet hat.",
};
const tokens: AuthTokens = {
  accent: "var(--primary)",
  foreground: "var(--foreground)",
  background: "var(--card)",
  radius: "10px",
  fontFamily: "inherit",
};

export function CloudAuth({
  children,
  locale,
}: {
  children: React.ReactNode;
  locale?: Locale;
}) {
  const { settings } = useBrowserAppearance();
  return (
    <AuthThemeProvider
      locale={locale}
      mode={settings.theme}
      light={tokens}
      dark={tokens}
    >
      {children}
    </AuthThemeProvider>
  );
}

export function CloudSignIn({ returnTo }: { returnTo: string }) {
  return (
    <CloudAuth>
      <SignInScreen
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
        onSignedIn={(destination) => location.assign(destination)}
      />
    </CloudAuth>
  );
}

export function CloudSetup() {
  const analytics = useAnalyticsConfig();
  return (
    <CloudAuth>
      <SetupScreen
        analytics={analytics}
        privacyDetails={privacyDetails}
        onSignedIn={() => location.assign("/cloud")}
      />
    </CloudAuth>
  );
}

export function CloudSecurity() {
  return (
    <CloudAuth locale="en">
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
  const analytics = useAnalyticsConfig();
  return (
    <CloudAuth locale="en">
      <SignInSettingsPanel
        embedded
        analytics={analytics}
        privacyDetails={privacyDetails}
      />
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
    <CloudAuth locale="en">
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
    <CloudAuth locale="en">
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
    <CloudAuth locale="en">
      <OrganizationConnectedApps
        organizationId={organizationId}
        securityUrl="/cloud/settings/security"
      />
    </CloudAuth>
  );
}
