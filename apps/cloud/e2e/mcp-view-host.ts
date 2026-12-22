import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { expect, type Frame, type Page } from "@playwright/test";

type Theme = "light" | "dark";
type DisplayMode = "inline" | "fullscreen";

interface Message {
  jsonrpc: "2.0";
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface HostOptions {
  view: string;
  input: Record<string, unknown>;
  result: unknown;
  tools?: Record<string, (args: Record<string, unknown>) => unknown>;
  theme?: Theme;
  displayModes?: DisplayMode[];
  deferResult?: boolean;
}

export interface ViewHost {
  frame: Frame;
  calls: ToolCall[];
  modelContext: string[];
  links: string[];
  sendResult(): Promise<void>;
  setContext(context: Record<string, unknown>): Promise<void>;
}

const axeSource = readFile(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

function textOf(params: Record<string, unknown> | undefined): string {
  const content = (params?.content ?? []) as { text?: string }[];
  return content.map((item) => item.text ?? "").join("\n");
}

export async function openView(
  page: Page,
  options: HostOptions,
): Promise<ViewHost> {
  const html = await readFile(
    new URL(`../dist/mcp-views/${options.view}.html`, import.meta.url),
    "utf8",
  );
  const calls: ToolCall[] = [];
  const modelContext: string[] = [];
  const links: string[] = [];
  const context = {
    theme: options.theme ?? "light",
    displayMode: "inline",
    availableDisplayModes: options.displayModes ?? ["inline"],
    locale: "en-US",
    platform: "web",
  };
  const post = (messages: Message[]) =>
    page.evaluate((list) => {
      const frame = document.getElementById("view") as HTMLIFrameElement;
      for (const message of list)
        frame.contentWindow?.postMessage(message, "*");
    }, messages);
  const notification = (method: string, params: unknown): Message => ({
    jsonrpc: "2.0",
    method,
    params: params as Record<string, unknown>,
  });
  const delivery = [
    notification("ui/notifications/tool-input", { arguments: options.input }),
    notification("ui/notifications/tool-result", {
      content: [{ type: "text", text: "Summary" }],
      structuredContent: options.result,
    }),
  ];

  function answer(message: Message): Message[] {
    const reply = (result: unknown): Message[] =>
      message.id === undefined
        ? []
        : [{ jsonrpc: "2.0", id: message.id, result } as Message];
    switch (message.method) {
      case "ui/initialize":
        return reply({
          protocolVersion: message.params?.protocolVersion,
          hostInfo: { name: "view-test-host", version: "1.0.0" },
          hostCapabilities: {
            openLinks: {},
            serverTools: {},
            updateModelContext: { text: {} },
          },
          hostContext: context,
        });
      case "ui/notifications/initialized":
        return options.deferResult ? [] : delivery;
      case "tools/call": {
        const call = message.params as unknown as ToolCall;
        calls.push({ name: call.name, arguments: call.arguments });
        const handler = options.tools?.[call.name];
        if (!handler)
          return reply({
            isError: true,
            content: [{ type: "text", text: `${call.name} is not available` }],
          });
        return reply({
          content: [{ type: "text", text: "Summary" }],
          structuredContent: handler(call.arguments),
        });
      }
      case "ui/request-display-mode": {
        const mode = message.params?.mode as DisplayMode;
        context.displayMode = mode;
        return [
          ...reply({ mode }),
          notification("ui/notifications/host-context-changed", {
            displayMode: mode,
          }),
        ];
      }
      case "ui/update-model-context":
        modelContext.push(textOf(message.params));
        return reply({});
      case "ui/open-link":
        links.push(String(message.params?.url));
        return reply({});
      default:
        return reply({});
    }
  }

  await page.exposeFunction("hostReceive", (message: Message) =>
    answer(message),
  );
  await page.setContent(
    '<!doctype html><html><body style="margin:0"><iframe id="view" title="View" style="display:block;border:0;width:100%;height:100vh"></iframe></body></html>',
  );
  await page.evaluate((source) => {
    const frame = document.getElementById("view") as HTMLIFrameElement;
    const host = window as unknown as {
      hostReceive(message: unknown): Promise<unknown[]>;
    };
    window.addEventListener("message", async (event) => {
      if (event.source !== frame.contentWindow) return;
      const message = event.data as {
        method?: string;
        params?: { height?: number };
      };
      if (
        message.method === "ui/notifications/size-changed" &&
        message.params?.height
      )
        frame.style.height = `${message.params.height}px`;
      for (const reply of await host.hostReceive(message))
        frame.contentWindow?.postMessage(reply, "*");
    });
    frame.srcdoc = source;
  }, html);
  const element = await page.waitForSelector("#view");
  const frame = await element.contentFrame();
  if (!frame) throw new Error("The view frame did not load");
  await frame.waitForSelector("#root");

  return {
    frame,
    calls,
    modelContext,
    links,
    sendResult: () => post(delivery),
    async setContext(changes) {
      Object.assign(context, changes);
      await post([
        notification("ui/notifications/host-context-changed", changes),
      ]);
    },
  };
}

export async function expectAccessible(frame: Frame): Promise<void> {
  await frame.evaluate(await axeSource);
  const violations = await frame.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run(
            context: Document,
            options: object,
          ): Promise<{ violations: { id: string; nodes: unknown[] }[] }>;
        };
      }
    ).axe;
    const result = await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
    });
    return result.violations.map(
      (violation) => `${violation.id} (${violation.nodes.length})`,
    );
  });
  expect(violations).toEqual([]);
}

export async function expectTouchTargets(frame: Frame): Promise<void> {
  const small = await frame.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((button) => ({
        name: button.getAttribute("aria-label") ?? button.textContent ?? "",
        box: button.getBoundingClientRect(),
      }))
      .filter(({ box }) => box.width < 44 || box.height < 44)
      .map(({ name }) => name),
  );
  expect(small).toEqual([]);
}

export async function expectFitsWidth(frame: Frame): Promise<void> {
  const overflow = await frame.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

export async function expectFitsHeight(frame: Frame): Promise<void> {
  await expect
    .poll(() =>
      frame.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      ),
    )
    .toBeLessThanOrEqual(1);
}
