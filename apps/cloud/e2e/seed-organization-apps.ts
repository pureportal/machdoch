import { randomUUID } from "node:crypto";
import { PostgresCloudDatabase } from "../src/server/cloud/database";
import { createCloudRuntime } from "../src/server/cloud/runtime";
import {
  completeTestSetup,
  createTestOwner,
  createTestSession,
} from "../src/server/cloud/test-database";

const connection = process.env.MACHDOCH_CLOUD_DATABASE_URL;
const origin = process.env.MACHDOCH_CLOUD_ORIGIN;
if (!connection || !origin)
  throw new Error(
    "MACHDOCH_CLOUD_DATABASE_URL and MACHDOCH_CLOUD_ORIGIN must be set",
  );

const database = new PostgresCloudDatabase(connection);
try {
  const owner = await createTestOwner(
    database,
    `lena-${randomUUID()}@becker.example`,
  );
  await completeTestSetup(database);
  await database.pool.query(
    "INSERT INTO auth_totp (user_id,secret_encrypted,key_version,confirmed_at) VALUES ($1,'enrolled',1,now())",
    [owner.userId],
  );
  const memberId = randomUUID();
  await database.pool.query(
    "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Robin Weber')",
    [memberId, `robin-${memberId}@becker.example`],
  );
  await database.pool.query(
    "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'member')",
    [owner.organizationId, memberId],
  );
  await createCloudRuntime(
    database,
    origin,
  ).identity.oauth.createPersonalAccessToken({
    userId: memberId,
    tenantId: owner.organizationId,
    name: "Nightly sync",
    scopes: ["mcp:read", "mcp:write"],
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const { cookie } = await createTestSession(database, owner.userId);
  process.stdout.write(JSON.stringify({ cookie }));
} finally {
  await database.close();
}
