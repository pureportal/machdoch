import { createPrivateKey, randomUUID } from "node:crypto";
import {
  createAuth,
  pwnedPasswordsCheck,
  type Auth,
  type AuthUser,
  type ClientAssertionKey,
  type ClientInfo,
  type FederationOptions,
  type Mailer,
} from "@pureportal/auth";
import {
  createAuthorizationServer,
  type AuthorizationServer,
} from "@pureportal/oauth";
import { createPgOAuthStore } from "@pureportal/oauth/pg";
import type { CloudActor } from "../../lib/cloud-contract";
import {
  cloudAdminRoles,
  cloudOrganizationRoles,
  cloudOwnerRole,
} from "../../lib/cloud-organization-roles";
import type { SettingsCipher } from "../settings-crypto";
import type { CloudDatabase } from "./database";
import { smtpConnection } from "./email/email-settings";
import { sendMail } from "./email/smtp";

export const cloudAuthSlug = "machdoch-cloud";
export const cloudSessionCookie = `__Host-${cloudAuthSlug}_session`;
export const cloudActionPagePath = "/cloud/sign-in/action";
export const cloudConsentPath = "/cloud/connect";
export const cloudEnrollmentResource = "/api/enroll";
const legalVersions = { terms: "2026-12", privacy: "2026-12" };
const grantEndingReasons = new Set([
  "password_changed",
  "factors_reset",
  "recovery",
  "organization_removed",
  "email_change_undone",
]);

export const installationSessionSql = `SELECT s.id_hash FROM auth_sessions s
  JOIN users u ON u.id=s.user_id
  JOIN cloud_installation i ON i.id=1
  JOIN organization_members m ON m.organization_id=i.organization_id AND m.user_id=s.user_id
  WHERE s.id_hash=$1 AND s.revoked_at IS NULL AND NOT s.pending_mfa
  AND s.expires_at>now() AND s.idle_expires_at>now() AND m.active AND u.status='active'`;

export interface CloudSession {
  actor: CloudActor;
  user: AuthUser;
  sessionHash: string;
  role: string;
  mfaRequired: boolean;
  stepUpFresh: boolean;
}

function requiredSecret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error(`${name} must hold at least 32 bytes.`);
  return value;
}

function pureportalFederation(): Pick<
  FederationOptions,
  "pureportal" | "clientAssertionKey"
> {
  const clientId = process.env.PUREPORTAL_ID_CLIENT_ID?.trim();
  const pem = process.env.PUREPORTAL_ACCOUNT_CLIENT_KEY?.trim();
  const kid = process.env.PUREPORTAL_ACCOUNT_CLIENT_KEY_ID?.trim();
  if (!clientId && !pem && !kid) return {};
  if (!clientId || !pem || !kid)
    throw new Error(
      "PUREPORTAL_ID_CLIENT_ID, PUREPORTAL_ACCOUNT_CLIENT_KEY and PUREPORTAL_ACCOUNT_CLIENT_KEY_ID must be set together.",
    );
  const issuer = process.env.PUREPORTAL_ACCOUNT_URL?.trim();
  const clientAssertionKey: ClientAssertionKey = {
    privateJwk: createPrivateKey(pem.replaceAll("\\n", "\n")).export({
      format: "jwk",
    }),
    kid,
    alg: "EdDSA",
  };
  return {
    clientAssertionKey,
    pureportal: { clientId, ...(issuer ? { issuer } : {}) },
  };
}

export class CloudIdentity {
  private instances?: { email: Auth; noEmail: Auth };
  private server?: AuthorizationServer;

  constructor(
    private readonly database: CloudDatabase,
    private readonly origin: string,
    private readonly cipher: SettingsCipher | null,
  ) {}

  async auth(): Promise<Auth> {
    this.instances ??= {
      email: this.createAuth(this.mailer()),
      noEmail: this.createAuth(undefined),
    };
    return (await this.emailEnabled())
      ? this.instances.email
      : this.instances.noEmail;
  }

  get oauth(): AuthorizationServer {
    this.server ??= createAuthorizationServer({
      issuer: this.origin,
      resourcePath: cloudEnrollmentResource,
      resourceName: "machdoch.cloud",
      tokenPrefix: "mchc",
      secret: requiredSecret("AUTH_SECRET"),
      store: createPgOAuthStore(this.database.pool),
      consentPath: cloudConsentPath,
      tenantAllowed: (userId, organizationId) =>
        this.activeMember(userId, organizationId),
    });
    return this.server;
  }

  async session(
    request: Request,
    client: ClientInfo,
  ): Promise<CloudSession | null> {
    const signedIn = await (await this.auth()).signedIn(request, client);
    if (!signedIn) return null;
    const membership = (
      await this.database.pool.query<{
        organization_id: string;
        role: string;
        require_mfa: boolean | null;
      }>(
        `SELECT m.organization_id,m.role,p.require_mfa FROM organization_members m
         JOIN users u ON u.id=m.user_id
         LEFT JOIN auth_sso_policies p ON p.organization_id=m.organization_id
         WHERE m.user_id=$1 AND m.active AND u.status='active'
         ORDER BY m.organization_id=(SELECT organization_id FROM cloud_installation WHERE id=1) DESC NULLS LAST,m.created_at
         LIMIT 1`,
        [signedIn.user.id],
      )
    ).rows[0];
    if (!membership) return null;
    const admin = cloudAdminRoles.includes(membership.role);
    return {
      actor: {
        userId: signedIn.user.id,
        organizationId: membership.organization_id,
      },
      user: signedIn.user,
      sessionHash: signedIn.session.idHash,
      role: membership.role,
      mfaRequired: (admin || Boolean(membership.require_mfa)) && !signedIn.mfa,
      stepUpFresh: signedIn.stepUpFresh,
    };
  }

  async handle(request: Request, client: ClientInfo): Promise<Response | null> {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/auth/"))
      return (await this.auth()).handle(request, client);
    if (path.startsWith("/oauth/"))
      return this.oauth.handle(request, { clientAddress: client.ip ?? "" });
    return null;
  }

  async stepUpRequired(user: AuthUser): Promise<Response> {
    return (await this.auth()).stepUpRequired(user);
  }

  async issueSetupToken(): Promise<string | null> {
    return (await this.auth()).issueSetupToken();
  }

  async issueRecoveryToken(email: string): Promise<string | null> {
    return (await this.auth()).issueRecoveryToken(email);
  }

  async setupPending(session: CloudSession | null): Promise<boolean> {
    if (!session) {
      const users = await this.database.pool.query(
        "SELECT 1 FROM users LIMIT 1",
      );
      return users.rows.length === 0;
    }
    if (!cloudAdminRoles.includes(session.role)) return false;
    return !(await (await this.auth()).settings()).configured;
  }

  async maintain(): Promise<void> {
    await (await this.auth()).maintain();
    await this.oauth.cleanup();
  }

  async installationMember(
    userId: string,
    organizationId: string | null,
  ): Promise<boolean> {
    const found = await this.database.pool.query(
      `SELECT 1 FROM cloud_installation i
       JOIN organization_members m ON m.organization_id=i.organization_id
       JOIN users u ON u.id=m.user_id
       WHERE i.id=1 AND i.organization_id::text=$2 AND m.user_id::text=$1 AND m.active AND u.status='active'`,
      [userId, organizationId],
    );
    return found.rows.length > 0;
  }

  private async installationAdmin(userId: string): Promise<boolean> {
    const found = await this.database.pool.query(
      `SELECT 1 FROM cloud_installation i
       JOIN organization_members m ON m.organization_id=i.organization_id
       JOIN users u ON u.id=m.user_id
       WHERE i.id=1 AND m.user_id=$1 AND m.role=ANY($2) AND m.active AND u.status='active'`,
      [userId, cloudAdminRoles],
    );
    return found.rows.length > 0;
  }

  private async activeMember(
    userId: string,
    organizationId: string,
  ): Promise<boolean> {
    const found = await this.database.pool.query(
      `SELECT 1 FROM organization_members m JOIN users u ON u.id=m.user_id
       WHERE m.user_id::text=$1 AND m.organization_id::text=$2 AND m.active AND u.status='active'`,
      [userId, organizationId],
    );
    return found.rows.length > 0;
  }

  private async emailEnabled(): Promise<boolean> {
    const settings = await this.database.pool.query<{ enabled: boolean }>(
      `SELECT e.enabled FROM cloud_email_settings e
       JOIN cloud_installation i ON i.id=1 AND i.organization_id=e.organization_id`,
    );
    return settings.rows[0]?.enabled === true;
  }

  private mailer(): Mailer {
    return {
      send: async (message) => {
        const { connection, organization } = await this.database.transaction(
          async (sql) => {
            const installation = (
              await sql.query<{ id: string; name: string }>(
                "SELECT o.id,o.name FROM cloud_installation i JOIN organizations o ON o.id=i.organization_id WHERE i.id=1",
              )
            ).rows[0];
            if (!installation)
              throw new Error("The installation has no organization.");
            return {
              connection: await smtpConnection(
                sql,
                this.cipher,
                installation.id,
              ),
              organization: installation.name,
            };
          },
        );
        await sendMail(
          {
            connection,
            senderName: organization,
            recipient: message.to,
            messageId: `<${randomUUID()}@${new URL(this.origin).hostname}>`,
            subject: message.subject,
            text: message.text,
            html: message.html,
          },
          AbortSignal.timeout(20_000),
        );
      },
    };
  }

  private createAuth(mailer: Mailer | undefined): Auth {
    const origin = new URL(this.origin);
    const previousSecret = process.env.AUTH_SECRET_PREVIOUS?.trim();
    return createAuth({
      appName: "machdoch.cloud",
      slug: cloudAuthSlug,
      publicOrigin: origin.origin,
      pool: this.database.pool,
      secret: requiredSecret("AUTH_SECRET"),
      ...(previousSecret ? { previousSecret } : {}),
      kind: "business",
      methods: {
        passkey:
          origin.protocol === "https:" || origin.hostname === "localhost",
        email: mailer !== undefined,
        password: true,
      },
      ...(mailer ? { mailer } : {}),
      breachCheck:
        process.env.PASSWORD_BREACH_CHECK?.trim() === "off"
          ? null
          : pwnedPasswordsCheck(),
      legalVersions,
      theme: {
        logoUrl: `${origin.origin}/icon.svg`,
        accent: "#7bc8ef",
        foreground: "#0f172a",
        background: "#ffffff",
        radius: "10px",
        fontFamily: "system-ui, sans-serif",
      },
      actionPagePath: cloudActionPagePath,
      isInstanceAdmin: (user) => this.installationAdmin(user.id),
      federation: {
        ...pureportalFederation(),
        organizations: {
          roles: cloudOrganizationRoles,
          adminRoles: cloudAdminRoles,
          ownerRoles: [cloudOwnerRole],
        },
      },
      hooks: {
        ownerCreated: (user) => this.createInstallationOrganization(user),
        userCreated: (user) => this.nameUser(user),
        sessionsRevoked: async ({ userId, reason }) => {
          if (!grantEndingReasons.has(reason)) return;
          await this.oauth.revokeUser(userId);
          await this.database.pool.query(
            "UPDATE users SET authentication_epoch=nextval('cloud_authentication_generation') WHERE id=$1",
            [userId],
          );
        },
        memberChanged: async ({ organizationId, userId }) => {
          await this.database.pool.query(
            "UPDATE cloud_oauth_grants SET revoked_at=now() WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",
            [organizationId, userId],
          );
        },
        userDeleting: async (user) => {
          const membership = await this.database.pool.query(
            "SELECT 1 FROM organization_members WHERE user_id=$1 LIMIT 1",
            [user.id],
          );
          return membership.rows.length
            ? { blockedBy: "organization_member" }
            : undefined;
        },
        anomalyDetected: async (signal) => {
          console.warn("Cloud sign-in anomaly", signal);
        },
      },
    });
  }

  private async nameUser(user: AuthUser): Promise<void> {
    if (user.displayName) return;
    await this.database.pool.query(
      "UPDATE users SET display_name=COALESCE(display_name,split_part(email,'@',1),'Member') WHERE id=$1",
      [user.id],
    );
  }

  private async createInstallationOrganization(user: AuthUser): Promise<void> {
    const joined = await this.database.pool.query(
      `INSERT INTO organization_members (organization_id,user_id,role)
       SELECT organization_id,$1,$2 FROM cloud_installation WHERE id=1 AND organization_id IS NOT NULL`,
      [user.id, cloudOwnerRole],
    );
    if (joined.rowCount) return;
    const auth = await this.auth();
    const organizationId = await auth.createOrganization({
      name: new URL(this.origin).hostname,
      slug: cloudAuthSlug,
      ownerId: user.id,
      ownerRole: cloudOwnerRole,
    });
    await this.database.pool.query(
      "UPDATE cloud_installation SET organization_id=$1 WHERE id=1",
      [organizationId],
    );
  }
}
