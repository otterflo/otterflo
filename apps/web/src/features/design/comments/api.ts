/*
 * Comments on a design through the product API (contracts/design.md, "Comments"). They belong
 * to the file, so the routes take the design folder's node id.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { removeComment, upsertComment, type CommentAnchor, type CommentsList, type DesignComment } from "./threads";

const files = (workspaceId: string, nodeId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(nodeId)}/comments`;
const one = (commentId: string) => `/v1/comments/${encodeURIComponent(commentId)}`;

export const commentKeys = {
  list: (workspaceId: string, nodeId: string) => ["workspaces", workspaceId, "files", nodeId, "comments"] as const,
};

/** Every thread, open and resolved: the panel filters, and the header counts both. */
export const commentsQuery = (workspaceId: string, nodeId: string) =>
  queryOptions({
    queryKey: commentKeys.list(workspaceId, nodeId),
    queryFn: () => api.request<CommentsList>("GET", `${files(workspaceId, nodeId)}?status=all`),
    staleTime: 30_000,
  });

export interface NewComment {
  body: string;
  anchor?: CommentAnchor;
  parentId?: string;
}

function message(error: unknown, fallback: string): string {
  if (isApiError(error)) return error.message || fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Posts a comment or a reply, and puts it in the list at once. */
export function usePostComment(workspaceId: string, nodeId: string) {
  const queryClient = useQueryClient();
  const key = commentKeys.list(workspaceId, nodeId);
  return useMutation({
    mutationFn: (input: NewComment) => api.request<DesignComment>("POST", files(workspaceId, nodeId), input),
    onSuccess: (comment) => {
      queryClient.setQueryData<CommentsList>(key, (list) => (list ? upsertComment(list, comment) : list));
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error("Couldn't post the comment", { description: message(error, "Try again.") }),
  });
}

/** Resolves or reopens a thread (its root), or changes a comment's text. */
export function useUpdateComment(workspaceId: string, nodeId: string) {
  const queryClient = useQueryClient();
  const key = commentKeys.list(workspaceId, nodeId);
  return useMutation({
    mutationFn: ({ commentId, ...input }: { commentId: string; body?: string; resolved?: boolean }) =>
      api.request<DesignComment>("PATCH", one(commentId), input),
    onSuccess: (comment) => {
      queryClient.setQueryData<CommentsList>(key, (list) => (list ? upsertComment(list, comment) : list));
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error("Couldn't change the comment", { description: message(error, "Try again.") }),
  });
}

export function useDeleteComment(workspaceId: string, nodeId: string) {
  const queryClient = useQueryClient();
  const key = commentKeys.list(workspaceId, nodeId);
  return useMutation({
    mutationFn: (commentId: string) => api.request<void>("DELETE", one(commentId)).then(() => commentId),
    onSuccess: (commentId) => {
      queryClient.setQueryData<CommentsList>(key, (list) => (list ? removeComment(list, commentId) : list));
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error("Couldn't delete the comment", { description: message(error, "Try again.") }),
  });
}
