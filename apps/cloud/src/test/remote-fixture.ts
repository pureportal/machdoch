import type { CloudActor } from "../lib/cloud-contract";
import {
  createTestCloudDatabase,
  createTestOwner,
  createTestSession,
} from "../server/cloud/test-database";
import { initializeInstallation } from "../server/cloud/installation-storage";
import { cloudCredentialsCipher } from "../server/cloud/credential-storage";
import {
  createCloudRuntime,
  getCloudRuntime,
  setCloudRuntimeForTests,
} from "../server/cloud/runtime";
import { runtimeConfig } from "../server/config";
import { FleetDatabase } from "../server/database";
import { FleetStore } from "../server/fleet-store";
import { SettingsStore } from "../server/settings-store";
import { verifySettingsCipher } from "../server/settings-crypto";
import { GatewayHub } from "../server/gateway";
import type { FleetRuntime } from "../server/runtime";

let owner: CloudActor | null = null;

export async function createRemoteTestDatabase(): Promise<FleetDatabase> {
  const cloud = await createTestCloudDatabase();
  const database = new FleetDatabase(cloud);
  await database.initialize();
  return database;
}

export async function createRemoteTestRuntime(): Promise<FleetRuntime> {
  const cloudDatabase = await createTestCloudDatabase();
  const database = new FleetDatabase(cloudDatabase);
  await database.initialize();
  const installation = await initializeInstallation(cloudDatabase);
  const cipher = cloudCredentialsCipher(installation.credentials_key)!;
  const origin = "https://fleet.example.test";
  const cloud = createCloudRuntime(cloudDatabase, origin, {
    credentialsCipher: cipher,
  });
  owner = await createTestOwner(cloudDatabase);
  setCloudRuntimeForTests(cloud);
  const config = runtimeConfig(origin);
  const fleetStore = new FleetStore(database);
  await verifySettingsCipher(database, cipher);
  return {
    config,
    database,
    fleetStore,
    settingsStore: new SettingsStore(database),
    settingsCipher: cipher,
    gateways: new GatewayHub(config, fleetStore),
  };
}

export async function revokeRemoteTestSessions(): Promise<void> {
  const cloud = await getCloudRuntime();
  await cloud.database.transaction(async (sql) => {
    await sql.query(
      "UPDATE auth_sessions SET revoked_at=now() WHERE revoked_at IS NULL",
    );
  });
}

export function remoteTestOwner(): CloudActor {
  if (!owner) throw new Error("Create the remote test runtime first.");
  return owner;
}

export async function createRemoteTestSession(): Promise<string> {
  return (
    await createTestSession(
      (
        await getCloudRuntime()
      ).database,
      remoteTestOwner().userId,
    )
  ).cookie;
}
