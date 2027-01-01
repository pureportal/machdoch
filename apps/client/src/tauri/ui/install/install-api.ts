import { invoke } from "@machdoch/media-studio/tauri/ui/media/media-platform.js";

export type FileState =
  | "missing"
  | "queued"
  | "downloading"
  | "paused"
  | "partial"
  | "verifying"
  | "preparing"
  | "complete"
  | "failed"
  | "corrupt"
  | "outdated";

export const STATE_LABELS: Record<FileState, string> = {
  missing: "Not installed",
  queued: "Queued",
  downloading: "Downloading",
  paused: "Paused",
  partial: "Partial",
  verifying: "Verifying",
  preparing: "Preparing",
  complete: "Installed",
  failed: "Failed",
  corrupt: "Corrupt",
  outdated: "Update available",
};

export type ComponentGroup =
  | "audio"
  | "chat"
  | "image"
  | "video"
  | "3d"
  | "parts"
  | "runtimes";
export type Fit = "fits" | "needs-offloading" | "unsupported";
export type BackendChoice = "auto" | "directml" | "cuda" | "cpu";
export type Backend = Exclude<BackendChoice, "auto">;

export interface InstallFile {
  path: string;
  size: number;
  state: FileState;
  received: number;
  reason?: string;
  derived: boolean;
}

export interface InstallComponent {
  id: string;
  group: ComponentGroup;
  name: string;
  purpose: string;
  licenseName: string;
  licenseRequiresAcceptance: boolean;
  downloadBytes: number;
  diskBytes: number;
  remainingBytes: number;
  recommended: boolean;
  requires: string[];
  fit: Fit;
  state: FileState;
  received: number;
  files: InstallFile[];
}

export interface InstallOverview {
  location: string;
  defaultLocation: string;
  freeBytes: number | null;
  setupDone: boolean;
  backendChoice: BackendChoice;
  backend: Backend;
  device: {
    gpu: { name: string; vendor: string; vramBytes: number } | null;
    ramBytes: number;
  };
  busy: boolean;
  moving: boolean;
  components: InstallComponent[];
}

export interface InstallTarget {
  components?: string[];
  paths?: string[];
}

export const installApi = {
  overview: () => invoke<InstallOverview>("install_overview"),
  start: (components: string[], acceptedLicenses: string[]) =>
    invoke<InstallOverview>("install_start", { components, acceptedLicenses }),
  pause: (target: InstallTarget) =>
    invoke<InstallOverview>("install_pause", { target }),
  resume: (target: InstallTarget) =>
    invoke<InstallOverview>("install_resume", { target }),
  cancel: (target: InstallTarget) =>
    invoke<InstallOverview>("install_cancel", { target }),
  verify: () => invoke<InstallOverview>("install_verify"),
  repair: (components: string[]) =>
    invoke<InstallOverview>("install_repair", { components }),
  remove: (component: string) =>
    invoke<InstallOverview>("install_delete", { component }),
  setLocation: (location: string | null) =>
    invoke<InstallOverview>("install_set_location", { location }),
  setBackend: (backend: BackendChoice) =>
    invoke<InstallOverview>("install_set_backend", { backend }),
  finishSetup: () => invoke<InstallOverview>("install_finish_setup"),
  license: (component: string) =>
    invoke<string>("install_license", { component }),
};

export const errorText = (error: unknown): string =>
  typeof error === "object" && error !== null && "message" in error
    ? String(error.message)
    : String(error);

export const formatBytes = (bytes: number): string => {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes <= 0) return "0 KB";
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export const formatDuration = (seconds: number): string => {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const hours = Math.floor(seconds / 3600);
  return `${hours} h ${Math.round((seconds - hours * 3600) / 60)} min`;
};

export const isActive = (state: FileState): boolean =>
  state === "queued" ||
  state === "downloading" ||
  state === "verifying" ||
  state === "preparing";

export const isResumable = (state: FileState): boolean =>
  state === "paused" || state === "partial";

export const hasPausedFiles = (component: InstallComponent): boolean =>
  component.files.some((file) => isResumable(file.state));

export const needsRepair = (component: InstallComponent): boolean =>
  component.files.some(
    (file) => file.state === "failed" || file.state === "corrupt",
  );

export const installedBytes = (
  components: readonly InstallComponent[],
): number => {
  const sizes = new Map<string, number>();
  for (const component of components)
    for (const file of component.files)
      if (file.state === "complete") sizes.set(file.path, file.size);
  return [...sizes.values()].reduce((total, size) => total + size, 0);
};

export const problemOf = (component: InstallComponent): string | null =>
  component.files.find((file) => file.reason)?.reason ?? null;

const withRequirements = (
  ids: Iterable<string>,
  components: readonly InstallComponent[],
): InstallComponent[] => {
  const byId = new Map(
    components.map((component) => [component.id, component]),
  );
  const ordered = new Map<string, InstallComponent>();
  const visit = (id: string) => {
    const component = byId.get(id);
    if (!component || ordered.has(id)) return;
    ordered.set(id, component);
    component.requires.forEach(visit);
  };
  for (const id of ids) visit(id);
  return [...ordered.values()];
};

export const pendingInstall = (
  ids: Iterable<string>,
  components: readonly InstallComponent[],
): InstallComponent[] =>
  withRequirements(ids, components).filter(
    ({ state }) => state !== "complete" && !isActive(state),
  );
