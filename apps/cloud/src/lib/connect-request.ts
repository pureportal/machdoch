import { z } from "zod";

export const connectRequestId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export function connectPath(requestId: string): string {
  return `/oauth/consent?request=${encodeURIComponent(requestId)}`;
}
