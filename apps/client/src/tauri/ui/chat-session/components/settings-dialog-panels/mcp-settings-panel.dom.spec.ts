// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, useState } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { McpSettingsPanel } from "./mcp-settings-panel";
import type { McpSettingsControls } from "./types";

afterEach(cleanup);

const renderSettings = (servers: Record<string, unknown>[] = []) => {
  const raw = JSON.stringify({ schemaVersion: 1, servers });
  const onSave = vi.fn<(draft: string) => void>();
  const Panel = () => {
    const [draft, setDraft] = useState(raw);
    const setup: McpSettingsControls = {
      workspaceRoot: null,
      document: {
        scope: "user",
        path: "/settings/mcp.json",
        exists: true,
        raw,
      },
      draft,
      presets: [],
      commandsAvailable: false,
      loading: false,
      saving: false,
      discoveryServerId: "",
      discoveryBusy: false,
      discoveryOutput: null,
      oauthServerId: "",
      oauthCallback: "",
      oauthBusy: false,
      message: null,
      onDraftChange: setDraft,
      onSave: () => onSave(draft),
      onReload: vi.fn(),
      onPresetInsert: vi.fn(),
      onDiscoveryServerIdChange: vi.fn(),
      onDiscoverServer: vi.fn(),
      onRefreshDiscoveryCache: vi.fn(),
      onListDiscoveryCache: vi.fn(),
      onOAuthServerIdChange: vi.fn(),
      onOAuthCallbackChange: vi.fn(),
      onStartOAuth: vi.fn(),
      onFinishOAuth: vi.fn(),
    };
    return createElement(McpSettingsPanel, { setup, showProviderSync: false });
  };
  const result = render(
    createElement(TooltipProvider, { children: createElement(Panel) }),
  );
  return { ...result, onSave };
};

describe("MCP settings interactions", () => {
  it("keeps newlines and commas editable in stdio arguments and saves each argument", async () => {
    const user = userEvent.setup();
    const { onSave } = renderSettings([
      {
        id: "local",
        transport: { type: "stdio", command: "node", args: ["--transport"] },
      },
    ]);
    const args = screen.getByRole("textbox", {
      name: "Args",
    }) as HTMLTextAreaElement;

    await user.type(args, "{End}{Enter}stdio,");
    expect(args.value).toBe("--transport\nstdio,");
    await user.type(args, "--in-process");
    expect(args.value).toBe("--transport\nstdio,--in-process");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const saved = JSON.parse(onSave.mock.calls[0]![0]);
    expect(saved.servers[0].transport.args).toEqual([
      "--transport",
      "stdio",
      "--in-process",
    ]);
  });

  it("keeps incomplete environment lines editable without splitting commas in values", async () => {
    const user = userEvent.setup();
    const { onSave } = renderSettings([
      { id: "local", transport: { type: "stdio", command: "node" } },
    ]);
    const env = screen.getByRole("textbox", {
      name: "Env",
    }) as HTMLTextAreaElement;

    await user.type(env, "API_KEY=value,with,commas{Enter}MODE=fast");
    expect(env.value).toBe("API_KEY=value,with,commas\nMODE=fast");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const saved = JSON.parse(onSave.mock.calls[0]![0]);
    expect(saved.servers[0].transport.env).toEqual({
      API_KEY: "value,with,commas",
      MODE: "fast",
    });
  });

  it("keeps comma separators editable in OAuth scopes and runtime roots", async () => {
    const user = userEvent.setup();
    const { onSave } = renderSettings([
      {
        id: "local",
        transport: { type: "stdio", command: "node" },
        auth: { type: "oauth", scopes: ["openid"] },
        roots: "workspace",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "Auth" }));
    const scopes = screen.getByRole("textbox", {
      name: "Scopes",
    }) as HTMLInputElement;
    await user.type(scopes, "{End},profile");
    expect(scopes.value).toBe("openid,profile");

    await user.click(screen.getByRole("tab", { name: "Advanced" }));
    const roots = screen.getByRole("textbox", {
      name: "Roots",
    }) as HTMLInputElement;
    await user.type(roots, "{End},extra");
    expect(roots.value).toBe("workspace,extra");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const saved = JSON.parse(onSave.mock.calls[0]![0]);
    expect(saved.servers[0].auth.scopes).toEqual(["openid", "profile"]);
    expect(saved.servers[0].roots).toEqual(["workspace", "extra"]);
  });

  it("does not carry unfinished arguments to another server", () => {
    renderSettings([
      {
        id: "first",
        title: "First",
        transport: { type: "stdio", command: "node", args: ["--transport"] },
      },
      {
        id: "second",
        title: "Second",
        transport: { type: "stdio", command: "node", args: ["--transport"] },
      },
    ]);
    const args = screen.getByRole("textbox", {
      name: "Args",
    }) as HTMLTextAreaElement;
    fireEvent.change(args, { target: { value: "--transport," } });
    expect(args.value).toBe("--transport,");

    fireEvent.click(screen.getByRole("button", { name: /Second/ }));
    expect(
      (screen.getByRole("textbox", { name: "Args" }) as HTMLTextAreaElement)
        .value,
    ).toBe("--transport");
  });

  it("removes stdio fields when switching to HTTP and saving", () => {
    const { onSave } = renderSettings([
      {
        id: "blockbench",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["mcp-add"],
          cwd: "old-directory",
          env: { STDIO_ONLY: "true" },
          inheritEnvironment: true,
          stderr: "pipe",
        },
      },
    ]);
    fireEvent.change(screen.getByRole("combobox", { name: "Transport" }), {
      target: { value: "streamable-http" },
    });
    fireEvent.change(screen.getByLabelText("URL", { exact: true }), {
      target: { value: "http://localhost:32123/bb-mcp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(onSave.mock.calls[0]![0]);
    expect(saved.servers[0].transport).toEqual({
      type: "streamable-http",
      url: "http://localhost:32123/bb-mcp",
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Transport" }), {
      target: { value: "stdio" },
    });
    expect(
      (screen.getByLabelText("Command", { exact: true }) as HTMLInputElement)
        .value,
    ).toBe("");
  });

  it("shows transport validation after interaction and clears it when corrected", () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Add custom" }));
    const dialog = within(
      screen.getByRole("dialog", { name: "Add custom MCP server" }),
    );
    const shownError = (): HTMLElement | undefined =>
      dialog.queryAllByRole("alert").find((row) => row.textContent);
    expect(shownError()).toBeUndefined();
    const command = dialog.getByLabelText("Command", { exact: true });
    fireEvent.blur(command);
    expect(command.getAttribute("aria-invalid")).toBe("true");
    expect(command.getAttribute("aria-describedby")).toBe(
      shownError()?.firstElementChild?.id,
    );

    fireEvent.change(dialog.getByRole("combobox", { name: "Transport" }), {
      target: { value: "streamable-http" },
    });
    expect(shownError()).toBeUndefined();
    const url = dialog.getByLabelText("URL", { exact: true });
    fireEvent.change(url, { target: { value: "invalid" } });
    fireEvent.blur(url);
    expect(url.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(url, { target: { value: "http://localhost:9999/mcp" } });
    expect(shownError()).toBeUndefined();
    expect(
      (dialog.getByRole("button", { name: "Add server" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(dialog.getByRole("button", { name: "Add server" }));
    expect(
      screen.queryByRole("dialog", { name: "Add custom MCP server" }),
    ).toBeNull();
    expect(
      screen.getByRole("tab", { name: "Setup" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("switches server sections with arrow keys and keeps panels associated with their tabs", async () => {
    renderSettings([
      {
        id: "local",
        title: "Local",
        transport: { type: "stdio", command: "node" },
      },
    ]);
    const setup = screen.getByRole("tab", { name: "Setup" });
    setup.focus();
    fireEvent.keyDown(setup, { key: "ArrowRight" });
    const auth = screen.getByRole("tab", { name: "Auth" });
    await waitFor(() =>
      expect(auth.getAttribute("aria-selected")).toBe("true"),
    );
    expect(document.activeElement).toBe(auth);
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
      auth.id,
    );
    fireEvent.keyDown(auth, { key: "End" });
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "Advanced" })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
  });
});
