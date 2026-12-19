import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    test: { include: ["src/server/pureportal/tools-snapshot.export.ts"] },
  }),
);
