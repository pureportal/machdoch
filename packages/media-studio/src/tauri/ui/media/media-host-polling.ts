import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { isRemoteMedia } from "./media-platform";

export const pollMediaHost = (
  task: () => Promise<unknown>,
  intervalMs: number | (() => number),
): (() => void) =>
  pollWhileVisible(task, intervalMs, { whileHidden: !isRemoteMedia() });
