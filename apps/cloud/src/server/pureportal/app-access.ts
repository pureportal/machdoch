import {
  createAuthorizationServer,
  type AuthorizationServer,
} from "@pureportal/oauth";
import { createPgOAuthStore } from "@pureportal/oauth/pg";
import { SLUG, TITLE } from "../../contract/shared";
import type { CloudDatabase } from "../cloud/database";
import { connectableOrganizations } from "./organizations";

export function authSecret(): string {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error("AUTH_SECRET must hold at least 32 bytes.");
  return value;
}

export class CloudAppAccess {
  private authorizationServer?: AuthorizationServer;

  constructor(
    private readonly database: CloudDatabase,
    private readonly origin: string,
  ) {}

  get server(): AuthorizationServer {
    this.authorizationServer ??= createAuthorizationServer({
      issuer: this.origin,
      resourceName: TITLE,
      tokenPrefix: SLUG,
      secret: authSecret(),
      store: createPgOAuthStore(this.database.pool),
      tenantAllowed: async (userId, organizationId) =>
        (await connectableOrganizations(this.database, userId, organizationId))
          .length > 0,
    });
    return this.authorizationServer;
  }

  async revokeUser(userId: string, organizationId?: string): Promise<void> {
    if (this.origin) await this.server.revokeUser(userId, organizationId);
  }

  async revokeUsers(
    userIds: readonly string[],
    organizationId: string,
  ): Promise<void> {
    for (const userId of userIds) await this.revokeUser(userId, organizationId);
  }
}
