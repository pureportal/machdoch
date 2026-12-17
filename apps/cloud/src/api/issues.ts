import { api, call } from "./client";

export function readIssue(issueId: string, signal?: AbortSignal) {
  return call(
    api.GET("/issues/{issueId}", { params: { path: { issueId } }, signal }),
  );
}
