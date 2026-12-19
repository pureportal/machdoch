import { randomUUID } from "node:crypto";
import { defaultEstimateScale } from "../src/lib/cloud-contract";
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
    "UPDATE users SET display_name='Lena Becker' WHERE id=$1",
    [owner.userId],
  );
  await database.pool.query(
    "UPDATE organizations SET name='Becker Software' WHERE id=$1",
    [owner.organizationId],
  );
  const team = await createCloudRuntime(database, origin).planning.createTeam(
    owner,
    randomUUID(),
    {
      name: "Platform",
      key: "PLT",
      visibility: "organization",
      estimateScale: defaultEstimateScale,
    },
  );
  const { cookie } = await createTestSession(database, owner.userId);
  process.stdout.write(
    JSON.stringify({
      cookie,
      teamId: team.id,
      organizationName: "Becker Software",
    }),
  );
} finally {
  await database.close();
}
