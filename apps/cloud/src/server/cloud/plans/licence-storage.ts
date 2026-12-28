import type { LicenceStorage, StoredLicence } from "@pureportal/billing";
import type { SettingsCipher } from "../../settings-crypto";
import { requireCredentialStorage } from "../credential-storage";
import type { CloudDatabase } from "../database";

const credentialContext = (holderId: string) =>
  Buffer.from(JSON.stringify({ kind: "cloud.licence", holderId }));

export function createLicenceStorage(
  database: CloudDatabase,
  cipher: SettingsCipher | null,
): LicenceStorage {
  return {
    load: () =>
      database.transaction(async (sql) => {
        const row = (
          await sql.query<{
            holderId: string;
            credential: Uint8Array;
            token: string | null;
          }>(
            'SELECT holder_id AS "holderId",credential,token FROM cloud_licence',
          )
        ).rows[0];
        if (!row) return null;
        const storage = await requireCredentialStorage(sql, cipher);
        return {
          holderId: row.holderId,
          credential: storage
            .decrypt(
              Buffer.from(row.credential),
              credentialContext(row.holderId),
            )
            .toString("utf8"),
          token: row.token,
        };
      }),
    save: ({ holderId, credential, token }: StoredLicence) =>
      database.transaction(async (sql) => {
        const storage = await requireCredentialStorage(sql, cipher);
        await sql.query(
          `INSERT INTO cloud_licence (holder_id,credential,token) VALUES ($1,$2,$3)
           ON CONFLICT (id) DO UPDATE SET holder_id=excluded.holder_id,credential=excluded.credential,token=excluded.token`,
          [
            holderId,
            storage.encrypt(
              Buffer.from(credential),
              credentialContext(holderId),
            ),
            token,
          ],
        );
      }),
    clear: () =>
      database.transaction(async (sql) => {
        await sql.query("DELETE FROM cloud_licence");
      }),
  };
}
