import { Power } from "lucide-react";
import { MachdochLogo } from "@machdoch/product-ui/machdoch-logo";
import type { JSX, MouseEventHandler, ReactNode } from "react";
import {
  ControlTooltip,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { IS_DEVELOPMENT_BUILD } from "../../build-info";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { SUPPORTED_PROVIDER_ORDER } from "../../model-catalog";
import { getProviderLabel } from "@machdoch/product-ui/provider-labels";
import type { RuntimeProviderAvailability } from "../../runtime";
import { useEntitlement } from "../../plan/plan-runtime";

export interface ShellTitlebarProps {
  updateStatus?: ReactNode;
  quickChat?: ReactNode;
  downloads?: ReactNode;
  shutdownWhenIdle: {
    enabled: boolean;
    available: boolean;
    changing: boolean;
    error: string | null;
    toggle: () => Promise<void>;
  };
  providerStatuses: RuntimeProviderAvailability[];
  onUpgrade: () => void;
  onMinimizeWindow: MouseEventHandler<HTMLButtonElement>;
  onToggleMaximizeWindow: MouseEventHandler<HTMLButtonElement>;
  onCloseWindow: MouseEventHandler<HTMLButtonElement>;
}

export const ShellTitlebar = ({
  updateStatus,
  quickChat,
  downloads,
  shutdownWhenIdle,
  providerStatuses,
  onUpgrade,
  onMinimizeWindow,
  onToggleMaximizeWindow,
  onCloseWindow,
}: ShellTitlebarProps): JSX.Element => {
  const shutdownGranted = useEntitlement("scheduler") !== false;
  const runtimeProviderLookup = new Map(
    providerStatuses.map((entry) => [entry.provider, entry.configured]),
  );

  return (
    <div className="app-shell-titlebar relative z-30 flex h-10 w-full shrink-0 select-none items-center border-b border-slate-900 bg-slate-950/90 px-3">
      <div
        aria-hidden="true"
        className="absolute inset-0"
        data-tauri-drag-region
      />
      <div
        className="relative z-10 flex items-center gap-2"
        data-tauri-drag-region
      >
        <MachdochLogo className="h-4 w-4" data-tauri-drag-region />
        <span
          className="text-xs font-semibold text-slate-300"
          data-tauri-drag-region
        >
          Machdoch
        </span>
        {IS_DEVELOPMENT_BUILD ? (
          <span
            className="hidden sm:inline rounded-full border border-amber-300/35 bg-amber-300/10 px-2 py-0.5 text-[10px] font-medium text-amber-200"
            data-tauri-drag-region
          >
            Developer
          </span>
        ) : null}
      </div>
      {updateStatus}
      <div className="min-w-0 flex-1" data-tauri-drag-region />
      <div className="relative z-10 flex items-center gap-1" data-tauri-no-drag>
        {downloads}
        {quickChat ? (
          <>
            {quickChat}
            <div className="mx-1.5 hidden h-4 w-px bg-slate-800 sm:block" />
          </>
        ) : null}
        {SUPPORTED_PROVIDER_ORDER.map((provider) => {
          const configured = runtimeProviderLookup.get(provider) ?? false;

          return (
            <Tooltip key={provider}>
              <TooltipTrigger asChild>
                <div
                  className={cn(
                    "hidden sm:block mx-1 h-2 w-2 rounded-full",
                    configured
                      ? "bg-emerald-500 shadow-[0_0_8px_rgba(63,137,117,0.32)]"
                      : "bg-slate-700",
                  )}
                  data-tauri-no-drag
                />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <span className="font-semibold text-slate-200">
                  {getProviderLabel(provider)}
                </span>
                : {configured ? "Connected" : "Unconfigured"}
              </TooltipContent>
            </Tooltip>
          );
        })}
        <div className="mx-2 h-4 w-px bg-slate-800" />
        {shutdownWhenIdle.available ? (
          <ControlTooltip
            content={
              shutdownWhenIdle.enabled
                ? "Cancel shutdown when work finishes"
                : "Shut down PC when work finishes; forces apps to close"
            }
            side="bottom"
          >
            <button
              type="button"
              aria-label="Shut down PC when work finishes"
              aria-pressed={shutdownWhenIdle.enabled}
              disabled={shutdownWhenIdle.changing}
              onClick={() => {
                if (shutdownGranted) void shutdownWhenIdle.toggle();
                else onUpgrade();
              }}
              className={cn(
                "pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-50",
                shutdownWhenIdle.enabled
                  ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40 hover:bg-amber-400/30"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-100",
              )}
              data-tauri-no-drag
            >
              <Power aria-hidden="true" className="size-3.5" />
            </button>
          </ControlTooltip>
        ) : null}
        {shutdownWhenIdle.error ? (
          <span
            role="alert"
            className="max-w-64 truncate text-xs text-rose-300"
            title={shutdownWhenIdle.error}
          >
            {shutdownWhenIdle.error}
          </span>
        ) : null}
        <ControlTooltip content="Minimize" side="bottom">
          <button
            type="button"
            aria-label="Minimize window"
            className="pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
            data-tauri-no-drag
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={onMinimizeWindow}
            tabIndex={-1}
          >
            <svg aria-hidden="true" width="10" height="1" viewBox="0 0 10 1">
              <path fill="currentColor" d="M0 0h10v1H0z" />
            </svg>
          </button>
        </ControlTooltip>
        <ControlTooltip content="Maximize or restore" side="bottom">
          <button
            type="button"
            aria-label="Maximize or restore window"
            className="pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
            data-tauri-no-drag
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={onToggleMaximizeWindow}
            tabIndex={-1}
          >
            <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
              <path
                fill="currentColor"
                fillRule="evenodd"
                d="M1 1h8v8H1V1zm1 1v6h6V2H2z"
              />
            </svg>
          </button>
        </ControlTooltip>
        <ControlTooltip content="Close" side="bottom">
          <button
            type="button"
            aria-label="Close window"
            className="pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-500 hover:text-white"
            data-tauri-no-drag
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={onCloseWindow}
            tabIndex={-1}
          >
            <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
              <path
                fill="currentColor"
                fillRule="evenodd"
                d="M1.354 2.061l7.07 7.071-.707.707-7.071-7.071.708-.707z"
              />
              <path
                fill="currentColor"
                fillRule="evenodd"
                d="M8.425 1.354l.707.707-7.071 7.071-.707-.707 7.071-7.071z"
              />
            </svg>
          </button>
        </ControlTooltip>
      </div>
    </div>
  );
};
