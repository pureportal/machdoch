import { decodeCursor, encodeCursor } from "@pureportal/api";
import * as z from "zod";
import { SLUG } from "../../contract/shared";
import { isoTime } from "./context";

export function entityLinks(origin: string, type: string, id: string) {
  return {
    uri: `${SLUG}://${type}/${id}`,
    webUrl: `${origin}/open/${type}/${id}`,
  };
}

export function timestamps(row: {
  createdAt: Date | string;
  updatedAt: Date | string;
}) {
  return {
    createdAt: isoTime(row.createdAt),
    updatedAt: isoTime(row.updatedAt),
  };
}

const positionCursor = z.object({ position: z.number().int().min(0) });

export function pageOfList<T>(
  items: T[],
  input: { cursor?: string | undefined; limit: number },
) {
  const start = decodeCursor(input.cursor, positionCursor)?.position ?? 0;
  const end = start + input.limit;
  return {
    items: items.slice(start, end),
    nextCursor: end < items.length ? encodeCursor({ position: end }) : null,
  };
}
