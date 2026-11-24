import { RunView, type RunViewProps } from "../run-view";
import { useRun } from "../use-runs";
import { isPostsRun } from "./posts";
import { PostsRun } from "./posts-run";

/**
 * A run in the chat: one with posts shows what its agent posted, with its session a click away
 * (contracts/agent-runs.md, "Posts and the session"); any other run shows as it always has. A run
 * whose content the reader can't see (an owner or admin on someone else's chat) stays RunView's.
 */
export function ChatRun(props: RunViewProps) {
  const run = useRun(props.runId, { follow: props.live });
  if (!run.hidden && isPostsRun(run.run, props.replies)) return <PostsRun {...props} />;
  return <RunView {...props} />;
}
