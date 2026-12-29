import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { AiChat02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TreeNode } from "@/lib/tree/tree-state";
import { requestAttach } from "@/features/chats/attach-requests";
import { bringChat } from "@/features/chats/beside/moves";

/*
 * Ask about this file (First Light, "File header (unified)"): the AI chat button on every file's
 * bar. It does what a tab's "Add to chat" does: the chat beside the page shows, a new one when
 * there is none, and the file joins the message there. The page stays where it is.
 */

/** The file joins the message in the chat beside the page, which shows first if it was closed. */
export function askAboutFile(nodeId: string): void {
  bringChat();
  requestAttach(nodeId);
}

export function AskAboutFileButton({ node }: { node: TreeNode }) {
  return <AskButton onClick={() => askAboutFile(node.id)} />;
}

/** The button itself: the AI chat icon, 28px like every button in the bar. */
export function AskButton({ onClick }: { onClick?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Ask about this file" onClick={onClick} />}>
        <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent>Ask about this file</TooltipContent>
    </Tooltip>
  );
}
