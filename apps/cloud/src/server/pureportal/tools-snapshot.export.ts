import { writeFile } from "node:fs/promises";
import { createContext, exportSnapshot } from "@pureportal/conformance";
import { afterAll, it } from "vitest";
import { createCloudRuntime } from "../cloud/runtime";
import { createTestCloudDatabase } from "../cloud/test-database";
import { closePurePortal } from "./handler";
import { cloudConformanceTarget } from "./test-conformance";

const SNAPSHOT = new URL(
  "../../../../../openapi/machdoch-cloud.tools.json",
  import.meta.url,
);

const database = await createTestCloudDatabase();
const runtime = createCloudRuntime(database, "https://cloud.example.test");

afterAll(async () => {
  await closePurePortal(runtime);
  await database.close();
});

it("exports the tool snapshot", async () => {
  const snapshot = await exportSnapshot(
    createContext(await cloudConformanceTarget(runtime, null)),
  );
  await writeFile(SNAPSHOT, `${JSON.stringify(snapshot, null, 2)}\n`);
});
