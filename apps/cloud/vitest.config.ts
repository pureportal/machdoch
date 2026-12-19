import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  test: {
    exclude: [...configDefaults.exclude, "e2e/**"],
    hookTimeout: 120_000,
    testTimeout: 120_000,
    env: {
      AUTH_SECRET: "machdoch-cloud-test-secret-with-32-bytes",
      PASSWORD_BREACH_CHECK: "off",
    },
  },
});
