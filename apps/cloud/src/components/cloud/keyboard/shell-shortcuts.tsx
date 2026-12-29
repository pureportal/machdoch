"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SidebarAccess } from "@/lib/cloud-sidebar-contract";
import { goToTargets } from "../navigation";
import { useNewIssue } from "../new-issue";
import { Kbd } from "./kbd";
import {
  createOnPage,
  focusContent,
  focusSearch,
  moveInList,
  openTab,
} from "./page-focus";
import { ShortcutDialog } from "./shortcut-dialog";
import { useShortcutRegistry, useShortcuts } from "./shortcut-provider";

const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function ShellShortcuts({ access }: { access: SidebarAccess }) {
  const router = useRouter();
  const newIssue = useNewIssue();
  const { pendingStep } = useShortcutRegistry();
  const [help, setHelp] = useState(false);
  const targets = goToTargets(access);
  useShortcuts(
    [
      {
        keys: ["?"],
        label: "Show keyboard shortcuts",
        group: "General",
        run: () => setHelp(true),
      },
      {
        keys: ["mod+enter"],
        label: "Submit form",
        group: "General",
        run: () => false,
      },
      {
        keys: ["/"],
        label: "Search this page",
        group: "General",
        run: focusSearch,
      },
      {
        keys: digits,
        display: "1–9",
        label: "Switch tab",
        group: "General",
        run: (event) => openTab(Number(event.key) - 1),
      },
      ...(newIssue
        ? [
            {
              keys: ["c"],
              label: "New issue",
              group: "General" as const,
              run: () => newIssue(),
            },
          ]
        : []),
      {
        keys: ["n"],
        label: "New on this page",
        group: "General",
        run: createOnPage,
      },
      {
        keys: ["j"],
        label: "Next item",
        group: "Lists",
        repeat: true,
        run: () => moveInList(1, true),
      },
      {
        keys: ["k"],
        label: "Previous item",
        group: "Lists",
        repeat: true,
        run: () => moveInList(-1, true),
      },
      {
        keys: ["arrowdown"],
        label: "Next item",
        group: "Lists",
        repeat: true,
        run: () => moveInList(1, false),
      },
      {
        keys: ["arrowup"],
        label: "Previous item",
        group: "Lists",
        repeat: true,
        run: () => moveInList(-1, false),
      },
      ...targets.map((target) => ({
        keys: [`g ${target.key}`],
        label: target.label,
        group: "Go to" as const,
        run: () => {
          router.push(target.href);
          focusContent();
        },
      })),
    ],
    "shell",
  );
  return (
    <>
      {pendingStep === "g" && (
        <div className="cloud-go-to" role="status" aria-label="Go to">
          {targets.map((target) => (
            <span key={target.key}>
              <Kbd keys={target.key} />
              {target.label}
            </span>
          ))}
        </div>
      )}
      {help && <ShortcutDialog onClose={() => setHelp(false)} />}
    </>
  );
}
