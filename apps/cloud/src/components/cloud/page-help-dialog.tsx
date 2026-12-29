"use client";

import type { SidebarPage } from "@/lib/cloud-sidebar-contract";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { CloudMarkdown } from "./cloud-markdown";

export function PageHelpDialog({
  page,
  content,
  onClose,
}: {
  page: SidebarPage;
  content: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" className="cloud-page-help">
        <DialogTitle>{page.label}</DialogTitle>
        <DialogDescription>{page.description}</DialogDescription>
        <CloudMarkdown content={content} />
      </DialogContent>
    </Dialog>
  );
}
