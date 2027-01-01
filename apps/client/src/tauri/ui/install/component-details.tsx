import { ChevronDown, ChevronRight, Pause, Play, X } from "lucide-react";
import { useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import {
  formatBytes,
  installApi,
  isActive,
  isResumable,
  STATE_LABELS,
  type InstallComponent,
  type InstallFile,
} from "./install-api";
import type { RunInstallCommand } from "./install-store";
import { LicenseText } from "./license-text";

const fileName = (path: string): string => path.split("/").pop() ?? path;

function FileRow({
  file,
  run,
}: {
  file: InstallFile;
  run: RunInstallCommand;
}): JSX.Element {
  const name = fileName(file.path);
  const active = isActive(file.state);
  const resumable = isResumable(file.state);
  const target = { paths: [file.path] };
  return (
    <li
      className="relative flex h-8 items-center gap-3 text-xs"
      data-file={file.path}
    >
      <span
        className="min-w-0 flex-1 truncate text-slate-300"
        title={file.reason ? `${file.path}\n${file.reason}` : file.path}
      >
        {name}
        {file.reason ? (
          <span
            className={
              file.state === "downloading" ? "text-amber-300" : "text-red-300"
            }
          >
            {` · ${file.reason}`}
          </span>
        ) : null}
      </span>
      <span className="text-slate-400 tabular-nums">
        {formatBytes(file.size)}
      </span>
      <span className="w-24 text-right text-slate-400">
        {file.state === "missing" ? null : STATE_LABELS[file.state]}
      </span>
      <span className="flex w-13 shrink-0 justify-end gap-1">
        {!file.derived && active ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Pause ${name}`}
            onClick={() => run(() => installApi.pause(target))}
          >
            <Pause />
          </Button>
        ) : null}
        {!file.derived && resumable ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Resume ${name}`}
            onClick={() => run(() => installApi.resume(target))}
          >
            <Play />
          </Button>
        ) : null}
        {!file.derived && (active || resumable) ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Cancel ${name}`}
            onClick={() => run(() => installApi.cancel(target))}
          >
            <X />
          </Button>
        ) : null}
      </span>
      {file.state === "downloading" ? (
        <ProgressBar
          label={`${name} progress`}
          value={file.received}
          max={file.size}
          className="absolute inset-x-0 bottom-0 h-0.5"
        />
      ) : null}
    </li>
  );
}

function LicenseDisclosure({
  component,
}: {
  component: InstallComponent;
}): JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-1 justify-self-start rounded-sm text-left text-sky-300 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--ring)/50"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {component.licenseName}
        {open ? (
          <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
        )}
      </button>
      {open ? (
        <LicenseText component={component} className="col-span-2 h-64" />
      ) : null}
    </>
  );
}

export function ComponentDetails({
  id,
  component,
  requirements,
  problem,
  run,
}: {
  id: string;
  component: InstallComponent;
  requirements: readonly InstallComponent[];
  problem: string | null;
  run: RunInstallCommand;
}): JSX.Element {
  return (
    <div
      id={id}
      className="grid grid-cols-1 gap-3 pt-2 pr-4 pb-2 pl-12 text-xs"
    >
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 [&>dt]:text-slate-400">
        <dt>License</dt>
        <dd className="contents">
          <LicenseDisclosure component={component} />
        </dd>
        {requirements.length > 0 ? (
          <>
            <dt>Requires</dt>
            <dd className="text-slate-300">
              {requirements.map((requirement) => requirement.name).join(", ")}
            </dd>
          </>
        ) : null}
        {component.diskBytes !== component.downloadBytes ? (
          <>
            <dt>On disk</dt>
            <dd className="text-slate-300 tabular-nums">
              {formatBytes(component.diskBytes)}
            </dd>
          </>
        ) : null}
      </dl>
      <ul
        className="grid grid-cols-1 divide-y divide-(--app-border) border-t border-slate-800"
        aria-label={`${component.name} files`}
      >
        {component.files.map((file) => (
          <FileRow key={file.path} file={file} run={run} />
        ))}
      </ul>
      <p
        className={cn(
          "h-8 overflow-y-auto break-words",
          isActive(component.state) ? "text-amber-300" : "text-red-300",
        )}
      >
        {problem}
      </p>
    </div>
  );
}
