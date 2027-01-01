import "./backend";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@machdoch/media-studio/tauri/ui/components/ui/tooltip.js";
import { CommandProvider } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { SettingsCard } from "../../chat-session/components/settings-dialog-panels/shared";
import { ComponentsSettings } from "../../install/components-settings";
import { InstallStep } from "../../install/install-step";

const settingsView = new URLSearchParams(location.search).has("settings");

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <CommandProvider activeView="chat" runtime="tauri" platform="windows">
      <div className="h-dvh bg-slate-950 text-slate-100">
        {settingsView ? (
          <Dialog defaultOpen commandOverlayId="settings">
            <DialogContent
              aria-describedby={undefined}
              className="app-settings-dialog border-slate-800 bg-slate-950 text-slate-100 sm:max-w-4xl"
            >
              <DialogTitle>Settings</DialogTitle>
              <SettingsCard title="Components">
                <ComponentsSettings />
              </SettingsCard>
            </DialogContent>
          </Dialog>
        ) : (
          <InstallStep blocked={false} />
        )}
      </div>
    </CommandProvider>
  </TooltipProvider>,
);
