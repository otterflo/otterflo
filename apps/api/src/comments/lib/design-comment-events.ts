// What a comment on a design tells the design's activity stream (contracts/design.md, "Agent
// activity" and "Comments"). DesignEventsService publishes it on the Redis channel
// `design:<workspaceId>:<nodeId>`, stamped with `id` and `at`, and keeps it for the replay.
// Framework-free.

export const COMMENT_ACTIONS = ['created', 'edited', 'resolved', 'reopened', 'deleted'] as const;
export type CommentAction = (typeof COMMENT_ACTIONS)[number];

// A type, not an interface, so it fits the design events' open shape.
export type DesignCommentEvent = {
  type: 'design.comment';
  commentId: string;
  /** The thread's root comment: the comment itself for a root. */
  threadId: string;
  action: CommentAction;
};

export function designCommentEvent(commentId: string, threadId: string, action: CommentAction): DesignCommentEvent {
  return { type: 'design.comment', commentId, threadId, action };
}
