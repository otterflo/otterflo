import { designDisplayName } from "@otterflo/design";
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { AiChat02Icon, ArrowLeft01Icon, ArrowUpRight01Icon, HistoryIcon } from "@otterflo/ui/lib/icons";
import { useRef, useState, type ReactNode } from "react";
import { bringChat } from "@/features/chats/beside/moves";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import type { TreeNode } from "@/lib/tree/tree-state";
import { MenuItem, useDesignDialogs, WholeDesignItems } from "./designs/design-menu";
import { givesKeyboardBack } from "./designs/to-team";
import { DesignTasksMenu, LinkTaskDialog } from "./links/design-tasks";

/*
 * The ··· of an open design, whatever its kind: the page it was opened from, what its kind can do
 * (`children`), the tasks it is for and its history, then what can be done with it as a whole.
 */

/** The page a design was opened from. */
export interface WayBack {
  /** Its name: "DEV-12", "Invite emails". */
  label: string;
  go: () => void;
}

export function OpenDesignMenu({
  node,
  canEdit,
  back,
  onOpenInDesigns,
  onHistory,
  children,
}: {
  node: TreeNode;
  canEdit: boolean;
  back?: WayBack;
  /** In Files: the same design in Designs. */
  onOpenInDesigns?: () => void;
  onHistory?: () => void;
  children?: ReactNode;
}) {
  const { visible } = useChatBeside();
  const { openDialog, dialogs } = useDesignDialogs();
  const [linking, setLinking] = useState(false);
  // What was picked takes the keyboard with it: to the message box, or into a dialog.
  const takesFocus = useRef(false);
  const withFocus =
    <Args extends unknown[]>(does: (...args: Args) => void) =>
    (...args: Args) => {
      takesFocus.current = true;
      does(...args);
    };
  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) takesFocus.current = false;
        }}
      >
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="w-60" finalFocus={() => !takesFocus.current && givesKeyboardBack()}>
          {back ? <MenuItem icon={ArrowLeft01Icon} label={`Back to ${back.label}`} onClick={back.go} /> : null}
          {onOpenInDesigns ? <MenuItem icon={ArrowUpRight01Icon} label="Open in Designs" onClick={onOpenInDesigns} /> : null}
          {visible ? null : <MenuItem icon={AiChat02Icon} label="Ask about this design" onClick={withFocus(bringChat)} />}
          {back || onOpenInDesigns || !visible ? <DropdownMenuSeparator /> : null}
          {children}
          <DesignTasksMenu designId={node.id} canEdit={canEdit} onLink={withFocus(() => setLinking(true))} />
          <DropdownMenuSeparator />
          {onHistory ? <MenuItem icon={HistoryIcon} label="Version history" onClick={onHistory} /> : null}
          <WholeDesignItems
            design={{ node, stem: designDisplayName(node.name) }}
            openDialog={(dialog, design, team) => {
              takesFocus.current = !team;
              openDialog(dialog, design, team);
            }}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
      <LinkTaskDialog design={node} open={linking} onClose={() => setLinking(false)} />
    </>
  );
}
