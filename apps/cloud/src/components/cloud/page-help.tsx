"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Info } from "lucide-react";
import type { SidebarPage } from "@/lib/cloud-sidebar-contract";

const loadDialog = () =>
  import("./page-help-dialog").then((module) => module.PageHelpDialog);
const PageHelpDialog = dynamic(loadDialog, { ssr: false });

export function PageHelp({
  page,
  content,
}: {
  page: SidebarPage;
  content: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="cloud-topbar-button"
        aria-label={`About ${page.label}`}
        onPointerEnter={() => void loadDialog()}
        onClick={() => setOpen(true)}
      >
        <Info size={15} />
      </button>
      {open && (
        <PageHelpDialog
          page={page}
          content={content}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
