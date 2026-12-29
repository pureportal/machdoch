import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

export function SplitView({
  listLabel,
  detailLabel,
  open,
  onClose,
  list,
  children,
}: {
  listLabel: string;
  detailLabel: string;
  open: boolean;
  onClose: () => void;
  list: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="cloud-inbox-layout" data-open={open || undefined}>
      <section className="cloud-inbox-pane" aria-label={listLabel}>
        {list}
      </section>
      <section className="cloud-inbox-detail-pane" aria-label={detailLabel}>
        <button type="button" className="cloud-split-back" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" />
          {listLabel}
        </button>
        {children}
      </section>
    </div>
  );
}
