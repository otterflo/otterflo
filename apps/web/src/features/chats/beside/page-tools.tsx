import { Button } from "@otterflo/ui/components/button";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, Message01Icon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut } from "@otterflo/ui/lib/shortcuts";
import { CHAT_KEY } from "./keys";
import { chatKey } from "./moves";
import { useChatBeside } from "./use-chat-beside";

/*
 * What every page's top row has for the chat, at its right end: a button that brings the chat while
 * none is beside the page, and × while one is, which gives the chat the whole width. Each × is only
 * there while both are.
 */

function ToolButton({ label, icon, shortcut, onClick }: { label: string; icon: PartIcon; shortcut?: string; onClick: () => void }) {
  const platform = useKbdPlatform();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-keyshortcuts={shortcut ? ariaKeyShortcut(shortcut, platform) : undefined}
            data-header-button=""
            onClick={onClick}
            // As far from what is before it as the shared row's own × (`PageHeader`).
            className="ml-0.5"
          />
        }
      >
        <IconSlot icon={icon} />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {label}
        {shortcut ? <Kbd keys={shortcut} size="xs" variant="quiet" /> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function PageTools() {
  const { chat, closePage } = useChatBeside();
  if (chat !== null) return <ToolButton label="Close the page" icon={Cancel01Icon} onClick={closePage} />;
  return <ToolButton label="Chat" icon={Message01Icon} shortcut={CHAT_KEY} onClick={() => chatKey({ onScreen: false, inBox: false })} />;
}
