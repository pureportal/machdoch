import "./backend";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { CommandProvider } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import { ScrollArea } from "@machdoch/media-studio/tauri/ui/components/ui/scroll-area.js";
import { SettingsCard } from "../../chat-session/components/settings-dialog-panels/shared";
import { ComponentsPanel } from "../../install/components-panel";
import { InstallStep } from "../../install/install-step";

const settingsView = new URLSearchParams(location.search).has("settings");

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <CommandProvider activeView="chat" runtime="tauri" platform="windows">
      <div className="h-dvh bg-slate-950 text-slate-100">
        {settingsView ? (
          <ScrollArea
            type="auto"
            aria-label="Settings content"
            className="h-full min-h-0"
          >
            <div className="mx-auto grid w-full max-w-4xl min-w-0 content-start gap-6 px-5 py-5 md:px-8 md:py-6">
              <SettingsCard title="Components">
                <div className="py-5">
                  <ComponentsPanel />
                </div>
              </SettingsCard>
            </div>
          </ScrollArea>
        ) : (
          <InstallStep blocked={false} />
        )}
      </div>
    </CommandProvider>
  </TooltipProvider>,
);
