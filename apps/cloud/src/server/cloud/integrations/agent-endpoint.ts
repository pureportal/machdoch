import { createHmac, timingSafeEqual } from "node:crypto";
import type { AiMcpServer } from "@pureportal/ai";
import {
  createConnectionMcpEndpoint,
  type ConnectionMcpEndpoint,
} from "@pureportal/host/mcp";
import * as z from "zod";
import packageJson from "../../../../package.json";
import type { CloudActor } from "../../../lib/cloud-contract";
import type { SettingsCipher } from "../../settings-crypto";
import { isCloudError } from "../access";
import type { CloudIntegrations } from "./cloud-integrations";

const TOKEN_LIFETIME_SECONDS = 3_600;

const tokenClaims = z.object({
  organizationId: z.string(),
  userId: z.string(),
  connectionId: z.string(),
  expiresAt: z.number().int(),
});
type TokenClaims = z.infer<typeof tokenClaims>;

function unauthorized(): Response {
  return Response.json(
    { error: "The integration token is invalid or expired." },
    { status: 401, headers: { "www-authenticate": "Bearer" } },
  );
}

export class CloudAgentEndpoint {
  private readonly signingKey: Buffer | null;
  private endpoint: ConnectionMcpEndpoint | null = null;

  constructor(
    private readonly integrations: CloudIntegrations,
    credentialsCipher: SettingsCipher | null,
  ) {
    this.signingKey = credentialsCipher
      ? Buffer.from(
          credentialsCipher.derivedSecret("machdoch.cloud/agent-integrations"),
          "base64url",
        )
      : null;
  }

  async servers(actor: CloudActor): Promise<Record<string, AiMcpServer>> {
    const connections = await this.integrations.usable(actor);
    const expiresAt = Math.floor(Date.now() / 1000) + TOKEN_LIFETIME_SECONDS;
    const servers: Record<string, AiMcpServer> = {};
    for (const connection of connections) {
      if (servers[connection.namespace]) continue;
      servers[connection.namespace] = {
        type: "http",
        url: `${this.integrations.origin}/integrations/mcp/${connection.id}`,
        headers: {
          authorization: `Bearer ${this.sign({
            organizationId: actor.organizationId,
            userId: actor.userId,
            connectionId: connection.id,
            expiresAt,
          })}`,
        },
      };
    }
    return servers;
  }

  async serve(request: Request, connectionId: string): Promise<Response> {
    const claims = this.verify(
      request.headers.get("authorization")?.replace(/^Bearer /u, "") ?? "",
    );
    if (!claims || claims.connectionId !== connectionId) return unauthorized();
    try {
      await this.integrations.usableConnection(
        { organizationId: claims.organizationId, userId: claims.userId },
        connectionId,
      );
    } catch (error) {
      if (isCloudError(error) && error.status < 500) return unauthorized();
      throw error;
    }
    this.endpoint ??= createConnectionMcpEndpoint({
      host: this.integrations.host,
      server: {
        name: "machdoch-cloud-integrations",
        version: packageJson.version,
      },
    });
    return this.endpoint.fetch(request, connectionId);
  }

  async close(): Promise<void> {
    await this.endpoint?.close();
    this.endpoint = null;
  }

  private signature(payload: string): Buffer {
    if (!this.signingKey)
      throw new Error("Credential storage is not configured.");
    return createHmac("sha256", this.signingKey).update(payload).digest();
  }

  private sign(claims: TokenClaims): string {
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${payload}.${this.signature(payload).toString("base64url")}`;
  }

  private verify(token: string): TokenClaims | null {
    const [payload, signature] = token.split(".");
    if (!payload || !signature || !this.signingKey) return null;
    const expected = this.signature(payload);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return null;
    const claims = tokenClaims.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return claims.success && claims.data.expiresAt > Date.now() / 1000
      ? claims.data
      : null;
  }
}
