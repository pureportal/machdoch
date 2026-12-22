import {
  useApp,
  useHostStyles,
  type App,
  type McpUiDisplayMode,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/react";
import { useEffect, useState } from "react";

const VIEW_VERSION = "1.0.0";
const MODEL_CONTEXT_DELAY_MS = 600;

export interface ViewState<TData> {
  app: App | null;
  data: TData | null;
  context: McpUiHostContext;
  failed: boolean;
  setData: (data: TData) => void;
}

export function useView<TData>(
  name: string,
  displayModes: McpUiDisplayMode[],
): ViewState<TData> {
  const [data, setData] = useState<TData | null>(null);
  const [changedContext, setChangedContext] = useState<McpUiHostContext | null>(
    null,
  );
  const [toolFailed, setToolFailed] = useState(false);
  const { app, error } = useApp({
    appInfo: { name: `machdoch-cloud-${name}`, version: VIEW_VERSION },
    capabilities: { availableDisplayModes: displayModes },
    onAppCreated(created) {
      created.ontoolresult = (result) => {
        setToolFailed(result.isError === true);
        if (!result.isError) setData(result.structuredContent as TData);
      };
      created.onhostcontextchanged = () =>
        setChangedContext({ ...created.getHostContext() });
    },
  });
  useHostStyles(app, app?.getHostContext());
  const context = changedContext ?? app?.getHostContext() ?? {};

  useEffect(() => {
    const insets = context.safeAreaInsets;
    if (!insets) return;
    const style = document.documentElement.style;
    style.setProperty("--safe-top", `${insets.top}px`);
    style.setProperty("--safe-right", `${insets.right}px`);
    style.setProperty("--safe-bottom", `${insets.bottom}px`);
    style.setProperty("--safe-left", `${insets.left}px`);
  }, [context.safeAreaInsets]);

  return {
    app,
    data,
    context,
    failed: toolFailed || error !== null,
    setData,
  };
}

export async function callTool<TResult>(
  app: App,
  name: string,
  args: Record<string, unknown>,
): Promise<TResult> {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) {
    const message = result.content.find((item) => item.type === "text");
    throw new Error(message?.type === "text" ? message.text : `${name} failed`);
  }
  return result.structuredContent as TResult;
}

export function runWrite(
  app: App,
  operation: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  return callTool(app, "run_write_operation", { operation, input });
}

export function useModelContext(app: App | null, text: string | null): void {
  useEffect(() => {
    if (!app || !text || !app.getHostCapabilities()?.updateModelContext) return;
    const timer = setTimeout(
      () => void app.updateModelContext({ content: [{ type: "text", text }] }),
      MODEL_CONTEXT_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [app, text]);
}

export function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
