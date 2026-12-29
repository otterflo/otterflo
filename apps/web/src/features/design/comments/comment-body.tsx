import { Fragment } from "react";
import { parseBody, type MentionRef } from "./mentions";
import { commentMentions, type DesignComment } from "./threads";

/**
 * A comment's text with its mentions: people in the link color, agents in the text color (their mark carries the main color).
 * Names come from the comment's own list first, then the workspace's.
 */
export function CommentBody({ comment, nameOf }: { comment: Pick<DesignComment, "body" | "mentions">; nameOf: (ref: MentionRef) => string | null }) {
  const listed = new Map(commentMentions(comment).map((mention) => [`${mention.type}:${mention.id}`, mention.name ?? null]));
  return (
    <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
      {parseBody(comment.body).map((segment, index) =>
        segment.type === "text" ? (
          <Fragment key={index}>{segment.text}</Fragment>
        ) : (
          <span key={index} className={segment.kind === "agent" ? "font-medium text-foreground" : "font-medium text-link"}>
            @{listed.get(`${segment.kind}:${segment.id}`) ?? nameOf(segment) ?? (segment.kind === "agent" ? "an agent" : "someone")}
          </span>
        ),
      )}
    </p>
  );
}
