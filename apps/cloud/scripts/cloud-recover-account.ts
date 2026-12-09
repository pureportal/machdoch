import { parseArgs } from "node:util";
import { PostgresCloudDatabase } from "../src/server/cloud/database.ts";
import {
  CloudIdentity,
  cloudActionPagePath,
} from "../src/server/cloud/identity.ts";

const { positionals } = parseArgs({ allowPositionals: true });
const email = positionals[0]?.trim();
if (!email) throw new Error("Pass the account's email address.");
const connection = process.env.MACHDOCH_CLOUD_DATABASE_URL;
if (!connection)
  throw new Error(
    "Set MACHDOCH_CLOUD_DATABASE_URL to the PostgreSQL connection URL.",
  );

const database = new PostgresCloudDatabase(connection);
try {
  const origin = (
    await database.pool.query<{ origin: string | null }>(
      "SELECT origin FROM cloud_installation WHERE id=1",
    )
  ).rows[0]?.origin;
  if (!origin) throw new Error("The installation has no public address yet.");
  const token = await new CloudIdentity(
    database,
    origin,
    null,
  ).issueRecoveryToken(email);
  if (!token) throw new Error("No active account uses this email address.");
  process.stdout.write(
    `Recovery link, valid for 24 hours: ${origin}${cloudActionPagePath}#action=recover&token=${token}\n`,
  );
} finally {
  await database.close();
}
