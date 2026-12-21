import {
  clientMetadataResponse,
  createIntegrationHost,
  createTokenCipher,
  oauthCallbackResponse,
  type ConnectionSummary,
  type HostClientIdentity,
  type IntegrationHost,
} from "@pureportal/host";
import { createPgConnectionStore } from "@pureportal/host/pg";
import type { OrganizationOwner } from "@pureportal/host/api";
import packageJson from "../../../../package.json";
import type { CloudActor } from "../../../lib/cloud-contract";
import type { SettingsCipher } from "../../settings-crypto";
import { accessCan, CloudError, requireMembership } from "../access";
import type { CloudDatabase } from "../database";

export const INTEGRATIONS_PATH = "/settings/integrations";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function organizationOwner(organizationId: string): string {
  return `organization:${organizationId}`;
}

export function memberOwner(actor: CloudActor): string {
  return `organization:${actor.organizationId}:user:${actor.userId}`;
}

export interface ManagedIntegration {
  integration: string;
  name: string;
  url: string;
}

export class CloudIntegrations {
  readonly identity: HostClientIdentity;
  private readonly connectionHost: IntegrationHost | null;

  constructor(
    private readonly database: CloudDatabase,
    readonly origin: string,
    credentialsCipher: SettingsCipher | null,
  ) {
    const { protocol, hostname } = new URL(origin);
    const publicHttps = protocol === "https:" && !LOOPBACK_HOSTS.has(hostname);
    this.identity = {
      name: "machdoch.cloud",
      version: packageJson.version,
      redirectUri: `${origin}/oauth/callback`,
      ...(publicHttps ? { metadataUrl: `${origin}/oauth/client.json` } : {}),
      logoUri: `${origin}/icon-512.png`,
      clientUri: `${origin}/`,
    };
    this.connectionHost = credentialsCipher
      ? createIntegrationHost({
          store: createPgConnectionStore(database.pool),
          cipher: createTokenCipher([
            credentialsCipher.derivedSecret("machdoch.cloud/integrations"),
          ]),
          client: this.identity,
          views: false,
          allowPrivateNetworks:
            process.env.MACHDOCH_CLOUD_INTEGRATIONS_PRIVATE_NETWORK?.trim() ===
            "enabled",
        })
      : null;
  }

  get host(): IntegrationHost {
    if (!this.connectionHost)
      throw new CloudError(
        503,
        "credential_storage",
        "Credential storage is not configured. Contact your administrator.",
      );
    return this.connectionHost;
  }

  async organizationOf(actor: CloudActor): Promise<OrganizationOwner> {
    const access = await this.database.transaction((sql) =>
      requireMembership(sql, actor),
    );
    return {
      ownerId: organizationOwner(actor.organizationId),
      manage: accessCan(access, "settings.manage"),
    };
  }

  async usable(actor: CloudActor): Promise<ConnectionSummary[]> {
    await this.database.transaction((sql) => requireMembership(sql, actor));
    const host = this.connectionHost;
    if (!host) return [];
    const [own, shared] = await Promise.all([
      host.list(memberOwner(actor)),
      host.list(organizationOwner(actor.organizationId)),
    ]);
    return [...shared, ...own].filter(
      (connection) => connection.status === "connected",
    );
  }

  async usableConnection(
    actor: CloudActor,
    connectionId: string,
  ): Promise<ConnectionSummary> {
    const connection = (await this.usable(actor)).find(
      (candidate) => candidate.id === connectionId,
    );
    if (!connection)
      throw new CloudError(
        404,
        "not_found",
        "This integration is not connected. Connect it in Integrations.",
      );
    return connection;
  }

  async managedIntegrations(): Promise<ManagedIntegration[]> {
    const organizationId = (
      await this.database.transaction((sql) =>
        sql.query<{ organizationId: string }>(
          `SELECT organization_id AS "organizationId" FROM cloud_installation WHERE id=1 AND organization_id IS NOT NULL`,
        ),
      )
    ).rows[0]?.organizationId;
    if (!organizationId) return [];
    const managed = new Map<string, ManagedIntegration>();
    for (const connection of await this.host.list(
      organizationOwner(organizationId),
    ))
      if (connection.integration)
        managed.set(connection.serverUrl, {
          integration: connection.integration,
          name: connection.name,
          url: connection.serverUrl,
        });
    return [...managed.values()];
  }

  clientDocument(): Response {
    return this.identity.metadataUrl
      ? clientMetadataResponse(this.identity)
      : new Response(null, { status: 404 });
  }

  async callback(
    request: Request,
    actor: CloudActor | null,
  ): Promise<Response> {
    const owners = actor
      ? [
          memberOwner(actor),
          ...((await this.organizationOf(actor)).manage
            ? [organizationOwner(actor.organizationId)]
            : []),
        ]
      : [];
    return oauthCallbackResponse(this.host, request, {
      ownerIds: owners,
      returnPath: INTEGRATIONS_PATH,
      onError: (error) =>
        console.error(
          "Integration authorization failed",
          error instanceof Error ? error.name : "Unknown error",
        ),
    });
  }
}
