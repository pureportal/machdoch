import { MEDIA_UPSCALERS } from "../../../../core/media/upscale.js";
import { useEffect, useRef, useState } from "react";
import { open } from "../media-platform";
import { invoke } from "../media-platform";
import { BusyLabel } from "@machdoch/product-ui/stable-label";
import { Button } from "../../components/ui/button";
import { FloatingNotification } from "../../components/ui/notification";
import { Input } from "../../components/ui/input";

type ModelKind = "prompt" | "upscale" | "segment" | "vision" | "lip-sync";

const DOWNLOAD_LABELS: Record<ModelKind, string> = {
  prompt: "Download Qwen3 · 1.5 GB",
  segment: "Download Molmo 3 · 19.5 GB",
  vision: "Download Qwen3-VL · 4.3 GB",
  "lip-sync": "Download MuseTalk 1.5 · 3.9 GB",
  upscale: "Download model",
};

export function MediaWorkflowModelField({
  id,
  value,
  directory,
  modelKind,
  onChange,
}: {
  id: string;
  value: string;
  directory: boolean;
  modelKind: ModelKind;
  onChange: (value: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [upscaler, setUpscaler] = useState("upscale");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const install = async () => {
    setError(null);
    setInstalling(true);
    try {
      const path = await invoke<string>("media_install_workflow_model", {
        kind: modelKind === "upscale" ? upscaler : modelKind,
      });
      if (mounted.current) onChange(path);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not download the model. Check your connection and retry.",
      );
    } finally {
      setInstalling(false);
    }
  };
  const browse = async () => {
    setError(null);
    try {
      const selected = await open({
        directory,
        multiple: false,
        ...(directory
          ? {}
          : {
              filters: [
                { name: "Upscaler models", extensions: ["pth", "safetensors"] },
              ],
            }),
      });
      if (mounted.current && typeof selected === "string") onChange(selected);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not open the file picker. Enter the model path.",
      );
    }
  };
  return (
    <div className="mt-2 space-y-2">
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          disabled={installing}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          disabled={installing}
          onClick={() => void browse()}
        >
          Browse
        </Button>
      </div>
      {!value ? (
        <div className="flex flex-wrap gap-2">
          {modelKind === "upscale" ? (
            <select
              aria-label="Upscaler to download"
              value={upscaler}
              disabled={installing}
              onChange={(event) => setUpscaler(event.target.value)}
              className="min-w-0 rounded-md border border-input bg-background p-2 text-xs"
            >
              {MEDIA_UPSCALERS.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name} · {model.size}
                </option>
              ))}
            </select>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={installing}
            onClick={() => void install()}
          >
            <BusyLabel busy={installing} busyLabel="Downloading model…">
              {DOWNLOAD_LABELS[modelKind]}
            </BusyLabel>
          </Button>
        </div>
      ) : null}
      {error ? (
        <FloatingNotification tone="error" onDismiss={() => setError(null)}>
          {error}
        </FloatingNotification>
      ) : null}
    </div>
  );
}
