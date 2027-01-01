import { CopyContextMenu } from "@machdoch/media-studio/tauri/ui/components/ui/copy-context-menu.js";
import { copyText } from "@machdoch/media-studio/tauri/ui/lib/clipboard.js";
import {
  ArrowDown,
  Check,
  CircleAlert,
  Copy,
  TerminalSquare,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type UIEvent,
} from "react";
import type { WorkspaceRunConfigurationStatus } from "../../../shared/workspace-run.js";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import {
  collectWorkspaceRunLogs,
  workspaceRunConfigurationLabel,
} from "./workspace-run-model";

const OUTPUT_BOTTOM_THRESHOLD = 24;
const MAX_COMBINED_OUTPUT_ENTRIES = 400;
const COPIED_FEEDBACK_MS = 1_500;

export const WorkspaceRunOutput = ({
  status,
  failure,
  className,
}: {
  status: WorkspaceRunConfigurationStatus;
  failure: string | null;
  className?: string;
}): JSX.Element => {
  const outputRef = useRef<HTMLDivElement | null>(null);
  const followingRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const [copied, setCopied] = useState(false);
  const [configurationFilter, setConfigurationFilter] = useState("all");
  const logs = useMemo(() => collectWorkspaceRunLogs(status), [status]);
  const showsTaskLabels = status.configuration.kind === "composite";
  const visibleLogs = useMemo(() => {
    if (configurationFilter !== "all") {
      return logs.filter(
        (entry) => entry.configurationId === configurationFilter,
      );
    }
    return showsTaskLabels ? logs.slice(-MAX_COMBINED_OUTPUT_ENTRIES) : logs;
  }, [configurationFilter, logs, showsTaskLabels]);
  const latestSequence = visibleLogs.at(-1)?.entry.sequence ?? 0;
  const copyValue = visibleLogs
    .map(
      ({ label, entry }) =>
        `${showsTaskLabels ? `[${label}] ` : ""}${entry.line}`,
    )
    .join("\n");

  useLayoutEffect(() => {
    followingRef.current = true;
    setConfigurationFilter("all");
    setFollowing(true);
    const output = outputRef.current;
    if (output) output.scrollTop = output.scrollHeight;
  }, [status.configuration.id]);

  useLayoutEffect(() => {
    followingRef.current = true;
    setFollowing(true);
    const output = outputRef.current;
    if (output) output.scrollTop = output.scrollHeight;
  }, [configurationFilter]);

  useLayoutEffect(() => {
    const output = outputRef.current;
    if (output && followingRef.current) output.scrollTop = output.scrollHeight;
  }, [failure, latestSequence, logs.length]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const output = event.currentTarget;
    const nextFollowing =
      output.scrollHeight - output.scrollTop - output.clientHeight <=
      OUTPUT_BOTTOM_THRESHOLD;
    followingRef.current = nextFollowing;
    setFollowing((current) =>
      current === nextFollowing ? current : nextFollowing,
    );
  };

  const scrollToLatest = (): void => {
    const output = outputRef.current;
    if (!output) return;
    followingRef.current = true;
    setFollowing(true);
    output.scrollTop = output.scrollHeight;
  };

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-slate-800 px-4 text-xs text-slate-400">
        <TerminalSquare aria-hidden="true" className="size-3.5" />
        <span>Output</span>
        {status.configuration.kind === "composite" &&
        status.children.length > 1 ? (
          <select
            aria-label="Output task"
            value={configurationFilter}
            onChange={(event) =>
              setConfigurationFilter(event.currentTarget.value)
            }
            className="h-6 min-w-0 max-w-40 rounded border border-slate-700 bg-slate-950 px-1.5 text-[11px] text-slate-300 outline-none focus-visible:border-sky-500"
          >
            <option value="all">All tasks</option>
            {status.children.map((child) => (
              <option
                key={child.configuration.id}
                value={child.configuration.id}
              >
                {workspaceRunConfigurationLabel(child, status.children)}
              </option>
            ))}
          </select>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {!following ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={scrollToLatest}
            >
              <ArrowDown aria-hidden="true" className="size-3" />
              Latest
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={copied ? "Output copied" : "Copy output"}
            disabled={visibleLogs.length === 0}
            onClick={() =>
              void copyText(copyValue).then(
                () => setCopied(true),
                (cause: unknown) =>
                  console.error("Failed to copy run output", cause),
              )
            }
          >
            {copied ? (
              <Check aria-hidden="true" className="text-emerald-300" />
            ) : (
              <Copy aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
      <CopyContextMenu values={[{ label: "Copy output", value: copyValue }]}>
        <div
          ref={outputRef}
          role="log"
          aria-label={`${status.configuration.name} output`}
          aria-live="off"
          tabIndex={0}
          onScroll={handleScroll}
          className="app-workspace-run-output min-h-0 flex-1 cursor-text overflow-y-auto bg-slate-950 px-4 py-2 font-mono text-[11px] leading-5 outline-none select-text focus-visible:ring-2 focus-visible:ring-sky-500/70 focus-visible:ring-inset"
        >
          {visibleLogs.length === 0 ? (
            <span className="text-slate-600">No output yet</span>
          ) : (
            visibleLogs.map(({ configurationId, label, entry }) => (
              <div
                key={entry.sequence}
                className="flex min-w-0 items-start gap-1.5"
              >
                {showsTaskLabels ? (
                  <span className="shrink-0 text-slate-600">[{label}]</span>
                ) : null}
                <span
                  data-configuration-id={configurationId}
                  data-stream={entry.stream}
                  className={cn(
                    "min-w-0 [overflow-wrap:anywhere] break-words whitespace-pre-wrap",
                    entry.stream === "system"
                      ? "text-sky-300/70"
                      : entry.stream === "stderr"
                        ? "text-amber-100/80"
                        : "text-slate-300",
                  )}
                >
                  {entry.line || " "}
                </span>
              </div>
            ))
          )}
          {failure ? (
            <p
              role="alert"
              className="mt-2 flex items-start gap-2 font-sans text-xs leading-5 text-red-200"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
              />
              <span className="min-w-0 break-words">{failure}</span>
            </p>
          ) : null}
        </div>
      </CopyContextMenu>
    </div>
  );
};
