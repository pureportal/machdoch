import { allPages, api, call, type CloudLabel } from "@/api/client";

export function teamLabels(
  teamId: string,
  signal?: AbortSignal,
): Promise<CloudLabel[]> {
  return allPages((cursor) =>
    call(
      api.GET("/labels", {
        params: { query: { teamId, limit: 100, cursor } },
        signal,
      }),
    ),
  );
}
