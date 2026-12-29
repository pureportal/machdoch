import { describe, expect, it, vi } from "vitest";
import {
  agentGroup,
  arrangeEntries,
  issueGroup,
  type PaletteEntry,
} from "./palette-entry";

function entry(
  group: string,
  label: string,
  rest: Partial<PaletteEntry> = {},
): PaletteEntry {
  return {
    value: `${group}:${label}`,
    group,
    label,
    icon: null,
    run: vi.fn(),
    ...rest,
  };
}

const reconnect = entry(issueGroup, "ENG-1", { title: "Reconnect clients" });
const context = entry(issueGroup, "ENG-2", { title: "Add project context" });
const askAgent = entry(agentGroup, "Ask Agent", { when: "searching" });
const projects = entry("Go to", "Projects");
const newIssue = entry("Actions", "New issue");
const theme = entry("Actions", "Use light theme", { keywords: ["dark"] });
const recent = entry("Recent", "Cloud workspace", { when: "browsing" });
const releases = entry("Settings", "Release connections");
const entries = [
  reconnect,
  context,
  recent,
  newIssue,
  theme,
  projects,
  askAgent,
  releases,
];

function labels(search: string): string[] {
  return arrangeEntries(entries, search).flatMap((group) =>
    group.entries.map(({ label }) => label),
  );
}

describe("arrangeEntries", () => {
  it("keeps the given order while browsing", () => {
    expect(arrangeEntries(entries, " ").map(({ name }) => name)).toEqual([
      issueGroup,
      "Recent",
      "Actions",
      "Go to",
      "Settings",
    ]);
  });

  it("puts a page named like the query before issues", () => {
    expect(labels("proj").slice(0, 2)).toEqual(["Projects", "ENG-1"]);
  });

  it("puts issues before loose matches", () => {
    expect(labels("reconnect")[0]).toBe("ENG-1");
  });

  it("puts an exact identifier first in its group", () => {
    expect(labels("eng-2").slice(0, 2)).toEqual(["ENG-2", "ENG-1"]);
  });

  it("matches keywords and later words", () => {
    expect(labels("dark")[0]).toBe("Use light theme");
    expect(labels("issue")[0]).toBe("New issue");
  });

  it("offers Ask Agent last", () => {
    expect(labels("proj").at(-1)).toBe("Ask Agent");
    expect(labels("")).not.toContain("Ask Agent");
  });
});
