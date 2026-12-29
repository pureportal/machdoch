import { hasProperty, openProperty } from "./page-focus";
import { useShortcuts } from "./shortcut-provider";

const issueProperties = [
  { key: "s", property: "status", label: "Set status" },
  { key: "p", property: "priority", label: "Set priority" },
  { key: "a", property: "assignee", label: "Assign" },
  { key: "shift+e", property: "estimate", label: "Set estimate" },
  { key: "shift+c", property: "cycle", label: "Set cycle" },
  { key: "shift+p", property: "project", label: "Set project" },
];

export function useIssuePropertyShortcuts(writable: boolean): void {
  useShortcuts(
    writable
      ? issueProperties.map(({ key, property, label }) => ({
          keys: [key],
          label,
          group: "This page" as const,
          available: () => hasProperty(property),
          run: () => openProperty(property),
        }))
      : [],
  );
}
