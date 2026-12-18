"use client";

import { Webhook } from "lucide-react";
import {
  channelKindLabels,
  type ChannelKind,
  type PostState,
  type ReleaseStatus,
} from "@/lib/cloud-release-contract";

export const releaseStatusLabels: Record<ReleaseStatus, string> = {
  draft: "Draft",
  review: "In review",
  ready: "Ready",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  attention: "Needs attention",
};

export const postStateLabels: Record<PostState, string> = {
  draft: "Draft",
  approved: "Approved",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  failed: "Failed",
};

export function ChannelMark({
  kind,
  state,
}: {
  kind: ChannelKind;
  state?: PostState;
}) {
  return (
    <span
      className="cloud-channel-mark"
      data-kind={kind}
      data-state={state}
      title={
        state
          ? `${channelKindLabels[kind]} · ${postStateLabels[state]}`
          : channelKindLabels[kind]
      }
    >
      {kind === "linkedin" ? (
        "in"
      ) : kind === "reddit" ? (
        "r/"
      ) : (
        <Webhook size={11} aria-hidden="true" />
      )}
    </span>
  );
}

export function ReleaseStatusPill({ status }: { status: ReleaseStatus }) {
  return (
    <span className="cloud-release-status" data-status={status}>
      {releaseStatusLabels[status]}
    </span>
  );
}

export function mediaUrl(id: string): string {
  return `/api/v1/release-assets/${id}`;
}
