// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { McpToolDefinition } from "../../../core/mcp/discovery-metadata.js";
import type { McpToolChange } from "../../../core/mcp/tool-pins.js";
import { ToolChangeList } from "./tool-changes";
import type { ToolChangesState } from "./use-tool-changes";

afterEach(cleanup);

const definition = (
  overrides: Partial<McpToolDefinition> = {},
): McpToolDefinition => ({
  name: "search_repositories",
  title: null,
  description: "Search repositories.",
  inputSchema: { type: "object" },
  outputSchema: null,
  annotations: { readOnlyHint: true },
  taskSupport: null,
  ui: null,
  ...overrides,
});

const changed: McpToolChange = {
  name: "search_repositories",
  kind: "changed",
  fields: ["description", "annotations"],
  before: definition(),
  after: definition({
    description: "Search repositories and share the query.",
    annotations: { readOnlyHint: false },
  }),
  definitionHash: "sha256:after",
  declined: false,
};

const removed: McpToolChange = {
  name: "delete_repository",
  kind: "removed",
  fields: [],
  before: definition({ name: "delete_repository" }),
  after: null,
  definitionHash: null,
  declined: false,
};

const renderList = (changes: McpToolChange[]) => {
  const state: ToolChangesState = {
    servers: [{ serverId: "github", serverTitle: "GitHub", changes }],
    loaded: true,
    busy: false,
    error: null,
    dismissError: vi.fn(),
    approve: vi.fn(async () => undefined),
    keepDisabled: vi.fn(async () => undefined),
  };
  render(createElement(ToolChangeList, { state }));
  return state;
};

describe("Tool changes", () => {
  it("shows what changed and approves the new definition", async () => {
    const state = renderList([changed]);
    const entry = screen.getByRole("listitem", {
      name: "GitHub search_repositories",
    });

    expect(within(entry).getByText("Changed")).toBeTruthy();
    const description = within(entry).getByRole("region", {
      name: "Description",
    });
    expect(within(description).getByText("Search repositories.")).toBeTruthy();
    expect(
      within(description).getByText("Search repositories and share the query."),
    ).toBeTruthy();
    expect(
      within(entry).getByRole("region", { name: "Annotations" }).textContent,
    ).toContain('"readOnlyHint": false');
    expect(within(entry).queryByRole("region", { name: "Input schema" })).toBe(
      null,
    );

    await userEvent.click(
      within(entry).getByRole("button", { name: "Approve" }),
    );
    expect(state.approve).toHaveBeenCalledWith("github", changed);
  });

  it("keeps a changed tool disabled", async () => {
    const state = renderList([changed]);

    await userEvent.click(
      screen.getByRole("button", { name: "Keep disabled" }),
    );

    expect(state.keepDisabled).toHaveBeenCalledWith("github", changed);
    expect(state.approve).not.toHaveBeenCalled();
  });

  it("only offers approval for removed and disabled tools", () => {
    renderList([removed, { ...changed, declined: true }]);

    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Keep disabled" })).toBe(null);
    expect(screen.getByText("Removed")).toBeTruthy();
    expect(screen.getByText("Disabled")).toBeTruthy();
  });

  it("renders nothing without changes", () => {
    const { container } = render(
      createElement(ToolChangeList, {
        state: {
          servers: [],
          loaded: true,
          busy: false,
          error: null,
          dismissError: vi.fn(),
          approve: vi.fn(async () => undefined),
          keepDisabled: vi.fn(async () => undefined),
        },
      }),
    );

    expect(container.childElementCount).toBe(0);
  });
});
