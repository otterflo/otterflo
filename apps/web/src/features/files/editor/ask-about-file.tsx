import { createContext, use } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { AiChat02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import type { TreeNode } from "@/lib/tree/tree-state";
import { requestAttach } from "@/features/chats/attach-requests";
import { useOpenItem } from "@/shell/use-open-item";

/*
 * Ask about this file (First Light, "File header (unified)"): the AI chat button on every file's
 * bar. It does what a tab's "Add to chat" does: the file joins the message in the chat beside it,
 * which shows first if it was hidden, or starts as a New chat about the file when there is none.
 */

/**
 * How the place showing the file brings its chat up before the file joins it. Home's editor panel
 * gives its own (./editor-panel.tsx: Show chat, or a New chat about this file). Without one (a
 * task's page in Tasks, a design in Design) the file opens in Home, where the chat beside it takes it.
 */
export const AskAboutFileContext = createContext<((nodeId: string) => void) | null>(null);

export function AskAboutFileButton({ node }: { node: TreeNode }) {
  const showChat = use(AskAboutFileContext);
  const opener = useOpenItem();
  const ask = () => {
    if (showChat) showChat(node.id);
    else opener.perform({ how: "go", activity: "files", to: at.file(node), file: node.id });
    requestAttach(node.id);
  };
  return <AskButton onClick={ask} />;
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
