import type {
  CloudRun,
  ExecutionProfile,
  RunDetail,
} from "@machdoch/fleet-protocol/cloud-execution";
import { allPages, api, call } from "@/api/client";

export async function listRuns(
  issueId: string | undefined,
  signal?: AbortSignal,
): Promise<CloudRun[]> {
  return (await allPages((cursor) =>
    call(
      api.GET("/runs", {
        params: { query: { issueId, cursor, limit: 100 } },
        signal,
      }),
    ),
  )) as CloudRun[];
}

export async function listExecutionProfiles(
  signal?: AbortSignal,
  projectId?: string,
): Promise<ExecutionProfile[]> {
  return (await allPages((cursor) =>
    call(
      api.GET("/execution-profiles", {
        params: { query: { projectId, cursor, limit: 100 } },
        signal,
      }),
    ),
  )) as ExecutionProfile[];
}

export async function readRun(
  runId: string,
  signal?: AbortSignal,
): Promise<RunDetail> {
  return (await call(
    api.GET("/runs/{runId}", { params: { path: { runId } }, signal }),
  )) as RunDetail;
}
