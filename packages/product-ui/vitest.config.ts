import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: [
      "src/**/*.dom.spec.tsx",
      "src/flow/*.spec.ts",
      "src/snapshot-refresh-coordinator.spec.ts",
      "src/fleet-operation-transport.spec.ts",
      "src/session-sidebar-actions.spec.ts",
      "src/recent-composer-models.spec.ts",
      "src/view-visibility.spec.ts",
      "src/share-structure.spec.ts",
      "src/session-project-filter.spec.ts",
      "src/session-filter-preferences.spec.ts",
      "src/workspace-option-search.spec.ts",
    ],
  },
});
