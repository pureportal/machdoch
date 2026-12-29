import type { MediaNodeType } from "./contracts.js";

export const VIDEO_EDIT_MODEL_ID = "local:kiwi-edit-5b";
export const VIDEO_CUTOUT_MODEL_ID = "local:ben3";

export const VIDEO_TOOL_MODEL_IDS: Partial<Record<MediaNodeType, string>> = {
  "operation.edit-video": VIDEO_EDIT_MODEL_ID,
  "operation.video-cutout": VIDEO_CUTOUT_MODEL_ID,
};
