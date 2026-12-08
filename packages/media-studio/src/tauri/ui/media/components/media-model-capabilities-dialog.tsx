import { Check, Minus } from "lucide-react";
import { useState, type JSX } from "react";
import type { MediaModelDescriptor } from "../../../../core/media/contracts.js";
import { isMediaModelReady } from "../../../../core/media/model-readiness.js";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import {
  createMediaModelCapabilitySheets,
  type MediaModelCapabilityValue,
} from "../media-model-capabilities";

const modelStatus = (model: MediaModelDescriptor): string | null => {
  if (isMediaModelReady(model)) return null;
  if (model.target === "remote" && !model.configured) return "Not set up";
  if (model.target === "local" && !model.installed) return "Not installed";
  return "Not ready";
};

const modelHardware = (model: MediaModelDescriptor): string =>
  model.target === "remote"
    ? "Cloud"
    : model.minVramGb
      ? `${model.minVramGb} GB VRAM`
      : "Local";

const CapabilityCell = ({
  value,
}: {
  value: MediaModelCapabilityValue;
}): JSX.Element => {
  if (typeof value === "number" && value > 0) {
    return (
      <span className="font-semibold tabular-nums text-emerald-300">
        <span className="sr-only">Up to </span>
        {value}
      </span>
    );
  }
  return value === true ? (
    <>
      <Check aria-hidden className="mx-auto h-4 w-4 text-emerald-400" />
      <span className="sr-only">Yes</span>
    </>
  ) : (
    <>
      <Minus aria-hidden className="mx-auto h-4 w-4 text-slate-700" />
      <span className="sr-only">No</span>
    </>
  );
};

export const MediaModelCapabilitiesDialog = ({
  models,
  open,
  onOpenChange,
  onOpenModel,
}: {
  models: readonly MediaModelDescriptor[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenModel: (modelId: string) => void;
}): JSX.Element => {
  const sheets = createMediaModelCapabilitySheets(models);
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const sheet =
    sheets.find((candidate) => candidate.id === selectedSheetId) ?? sheets[0];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85vh] flex-col gap-4 sm:max-w-6xl"
      >
        <DialogHeader>
          <DialogTitle>Model capabilities</DialogTitle>
        </DialogHeader>
        {sheet ? (
          <>
            <div role="tablist" className="flex gap-1">
              {sheets.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  role="tab"
                  aria-selected={candidate.id === sheet.id}
                  onClick={() => setSelectedSheetId(candidate.id)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium",
                    candidate.id === sheet.id
                      ? "bg-slate-700 text-white"
                      : "text-slate-400 hover:bg-slate-900 hover:text-white",
                  )}
                >
                  {candidate.label}
                  <span className="ml-1.5 text-slate-500">
                    {candidate.models.length}
                  </span>
                </button>
              ))}
            </div>
            <div
              role="tabpanel"
              className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800"
            >
              <table className="w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 top-0 z-20 min-w-56 border-b border-slate-800 bg-slate-900 px-4 py-3 text-left text-xs font-medium text-slate-400"
                    >
                      Model
                    </th>
                    <th
                      scope="col"
                      className="sticky top-0 z-10 border-b border-slate-800 bg-slate-900 px-3 py-3 text-left text-xs font-medium text-slate-400"
                    >
                      Runs on
                    </th>
                    {sheet.columns.map((column) => (
                      <th
                        key={column.id}
                        scope="col"
                        className="sticky top-0 z-10 border-b border-slate-800 bg-slate-900 px-3 py-3 text-center text-xs font-medium whitespace-nowrap text-slate-400"
                      >
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.models.map((model) => {
                    const status = modelStatus(model);
                    const openable =
                      model.target === "local" || model.configured;
                    return (
                      <tr key={model.id} className="group">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 border-b border-slate-800/70 bg-slate-950 px-4 py-2.5 text-left font-normal group-hover:bg-slate-900"
                        >
                          {openable ? (
                            <button
                              type="button"
                              onClick={() => onOpenModel(model.id)}
                              className="text-left font-medium text-slate-100 hover:text-sky-300"
                            >
                              {model.displayName}
                            </button>
                          ) : (
                            <span className="font-medium text-slate-100">
                              {model.displayName}
                            </span>
                          )}
                          {status ? (
                            <div className="text-xs text-slate-500">
                              {status}
                            </div>
                          ) : null}
                        </th>
                        <td className="border-b border-slate-800/70 px-3 py-2.5 text-xs whitespace-nowrap text-slate-400 group-hover:bg-slate-900">
                          {modelHardware(model)}
                        </td>
                        {sheet.columns.map((column) => (
                          <td
                            key={column.id}
                            className="border-b border-slate-800/70 px-3 py-2.5 text-center group-hover:bg-slate-900"
                          >
                            <CapabilityCell value={column.read(model)} />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="flex min-h-40 items-center justify-center text-sm text-slate-500">
            No models
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
