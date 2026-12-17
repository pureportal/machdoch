export type CommentUpdate =
  | { kind: "edit"; body: string; revision: number }
  | { kind: "delete"; revision: number };

export interface CloudComment {
  id: string;
  issueId: string;
  authorId: string;
  author: string;
  body: string;
  revision: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}
