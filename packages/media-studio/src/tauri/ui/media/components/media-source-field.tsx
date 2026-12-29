import { LoaderCircle, Upload } from "lucide-react";
import type { MediaAssetRecord } from "../../../../core/media/contracts.js";
import { mediaAssetLabel } from "../../../../core/media/asset-label.js";
import { Button } from "../../components/ui/button";

export function MediaSourceField({
  label,
  importLabel,
  changeLabel,
  source,
  importing,
  disabled,
  choosing,
  pickerId,
  onImport,
  onChoosingChange,
}: {
  label: string;
  importLabel: string;
  changeLabel: string;
  source: MediaAssetRecord | undefined;
  importing: boolean;
  disabled: boolean;
  choosing: boolean;
  pickerId: string;
  onImport: () => void;
  onChoosingChange: (choosing: boolean) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-200">{label}</h2>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onImport}
        >
          {importing ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <Upload aria-hidden="true" />
          )}
          {importLabel}
        </Button>
      </div>
      {source ? (
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-200">
            {mediaAssetLabel(source)}
          </p>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-expanded={choosing}
            aria-controls={choosing ? pickerId : undefined}
            onClick={() => onChoosingChange(!choosing)}
          >
            {choosing ? "Close selection" : changeLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
