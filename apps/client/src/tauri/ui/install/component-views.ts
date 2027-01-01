import type {
  ComponentGroup,
  FileState,
  InstallComponent,
} from "./install-api";

export type ComponentView =
  | "recommended"
  | "all"
  | "installed"
  | "downloads"
  | ComponentGroup;

export const GROUP_LABELS: Record<ComponentGroup, string> = {
  audio: "Speech & audio",
  chat: "Chat & search",
  image: "Images",
  video: "Video",
  "3d": "3D",
  parts: "Model parts",
  runtimes: "Runtimes",
};

export const GROUPS = Object.keys(GROUP_LABELS) as ComponentGroup[];

const INSTALLED_STATES: ReadonlySet<FileState> = new Set([
  "complete",
  "outdated",
  "corrupt",
]);

export const isInstallable = (component: InstallComponent): boolean =>
  component.fit !== "unsupported" &&
  (component.state === "missing" || component.state === "outdated");

export const matchesView = (
  component: InstallComponent,
  view: ComponentView,
): boolean => {
  switch (view) {
    case "recommended":
      return component.recommended && component.fit !== "unsupported";
    case "all":
      return true;
    case "installed":
      return INSTALLED_STATES.has(component.state);
    case "downloads":
      return (
        component.state !== "missing" && !INSTALLED_STATES.has(component.state)
      );
    default:
      return component.group === view;
  }
};

export const matchesSearch = (
  component: InstallComponent,
  query: string,
): boolean => {
  const text =
    `${component.name} ${component.purpose} ${GROUP_LABELS[component.group]}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((term) => text.includes(term));
};
