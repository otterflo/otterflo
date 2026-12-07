import { useContext, type ReactNode } from "react";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { openHere } from "@/features/chats/item-cards/item-card";
import type { OpenItem } from "./open-item";
import { useOpenItem } from "./use-open-item";

interface OpenLinkProps {
  item: OpenItem;
  className?: string;
  title?: string;
  /** Before it opens in this tab: close a sheet or a popover. */
  onOpen?: () => void;
  children: ReactNode;
}

/**
 * A link to a task, file, design, folder, chat or plugin that opens it where it opens from the
 * activity the tab shows (./open-item.ts). A plain click opens it in this tab; ⌘ or Ctrl and the
 * middle button keep the browser's new tab. Outside a workspace (a test, a gallery) it is the
 * words alone.
 */
export function OpenLink(props: OpenLinkProps) {
  if (!useContext(ActiveWorkspaceContext)) {
    return (
      <a title={props.title} className={props.className}>
        {props.children}
      </a>
    );
  }
  return <WorkspaceOpenLink {...props} />;
}

function WorkspaceOpenLink({ item, className, title, onOpen, children }: OpenLinkProps) {
  const opener = useOpenItem();
  return (
    <a
      href={opener.href(item)}
      title={title}
      className={className}
      onClick={(event) =>
        openHere(event, () => {
          onOpen?.();
          opener.open(item);
        })
      }
    >
      {children}
    </a>
  );
}
