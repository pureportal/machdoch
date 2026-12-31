import {
  AudioLines,
  Box,
  CircleCheck,
  Cpu,
  Download,
  Film,
  Image,
  LayoutGrid,
  MessageSquare,
  Puzzle,
  Star,
  type LucideIcon,
} from "lucide-react";
import type { JSX } from "react";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import {
  GROUP_LABELS,
  GROUPS,
  matchesView,
  type ComponentView,
} from "./component-views";
import type { ComponentGroup, InstallComponent } from "./install-api";

const GROUP_ICONS: Record<ComponentGroup, LucideIcon> = {
  audio: AudioLines,
  chat: MessageSquare,
  image: Image,
  video: Film,
  "3d": Box,
  parts: Puzzle,
  runtimes: Cpu,
};

const VIEWS: ReadonlyArray<{
  id: ComponentView;
  label: string;
  icon: LucideIcon;
}> = [
  { id: "recommended", label: "Recommended", icon: Star },
  { id: "all", label: "All", icon: LayoutGrid },
  { id: "installed", label: "Installed", icon: CircleCheck },
  { id: "downloads", label: "Downloads", icon: Download },
  ...GROUPS.map((group) => ({
    id: group,
    label: GROUP_LABELS[group],
    icon: GROUP_ICONS[group],
  })),
];

export function ComponentViewsNav({
  components,
  view,
  onViewChange,
}: {
  components: readonly InstallComponent[];
  view: ComponentView;
  onViewChange: (view: ComponentView) => void;
}): JSX.Element {
  return (
    <nav
      aria-label="Categories"
      className="flex gap-0.5 p-2 max-md:overflow-x-auto border-slate-800 max-md:border-b md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto"
    >
      {VIEWS.map(({ id, label, icon: Icon }) => {
        const current = id === view;
        return (
          <button
            key={id}
            type="button"
            aria-current={current ? "true" : undefined}
            onClick={() => onViewChange(id)}
            className={cn(
              "flex h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-(--ring)/50",
              id === GROUPS[0] && "md:mt-3",
              current
                ? "bg-slate-800 font-medium text-slate-100"
                : "text-slate-300 hover:bg-(--app-hover)",
            )}
          >
            <Icon aria-hidden="true" className="size-4 text-slate-400" />
            <span className="whitespace-nowrap">{label}</span>
            <span className="ml-auto text-xs font-normal text-slate-400 tabular-nums">
              {
                components.filter((component) => matchesView(component, id))
                  .length
              }
            </span>
          </button>
        );
      })}
    </nav>
  );
}
