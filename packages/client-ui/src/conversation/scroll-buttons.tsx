import { ArrowDown, ArrowUp, type LucideIcon } from "lucide-react";
import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";

export interface ScrollButtonProps {
  onClick: () => void;
  className?: string;
}

const ScrollButton = ({
  icon: Icon,
  label,
  onClick,
  className,
}: ScrollButtonProps & { icon: LucideIcon; label: string }): JSX.Element => (
  <Button
    type="button"
    variant="outline"
    size="icon"
    aria-label={label}
    onClick={onClick}
    className={cn(
      "absolute z-20 h-10 w-10 rounded-full border-sky-400/30 bg-slate-950/90 text-sky-100 shadow-lg shadow-slate-950/35 backdrop-blur-xl hover:bg-slate-900 hover:text-white",
      className,
    )}
  >
    <Icon className="h-4 w-4" />
  </Button>
);

export const ScrollToTopButton = (props: ScrollButtonProps): JSX.Element => (
  <ScrollButton icon={ArrowUp} label="Scroll to top" {...props} />
);

export const ScrollToNewestButton = (props: ScrollButtonProps): JSX.Element => (
  <ScrollButton icon={ArrowDown} label="Scroll to newest message" {...props} />
);
