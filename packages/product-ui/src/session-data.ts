import type {
  SessionIndexPage,
  SessionIndexQuery,
  SessionMessagePage,
} from "@machdoch/fleet-protocol/session-data";

export interface SessionDataSource {
  index(query: SessionIndexQuery): Promise<SessionIndexPage>;
  messages(sessionId: string): Promise<SessionMessagePage["messages"]>;
  export(sessionIds: string[]): Promise<unknown>;
  import(file: File): Promise<void>;
}
