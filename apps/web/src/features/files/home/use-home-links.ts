import { useCallback, type MouseEvent } from "react";
import { openHere } from "@/features/chats/item-cards/item-card";
import { useOpenItem } from "@/shell/use-open-item";
import type { Leads } from "./changed";

/** What a link on Home is: where it points, and what a click on it does. */
export interface HomeLink {
  href: string;
  target?: string;
  rel?: string;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}

export type LinkTo = (leads: Leads) => HomeLink;

/**
 * Home's links: real ones, so ⌘-click and the middle button open a new tab, and a plain click opens the
 * thing where the app opens it (shell/open-item.ts). Following one says the person saw Home (`onSeen`).
 */
export function useHomeLinks(onSeen: () => void): LinkTo {
  const opener = useOpenItem();
  return useCallback(
    (leads) => {
      if ("url" in leads) return { href: leads.url, target: "_blank", rel: "noopener noreferrer", onClick: onSeen };
      return {
        href: opener.href(leads.item),
        onClick: (event) => {
          onSeen();
          openHere(event, () => opener.open(leads.item));
        },
      };
    },
    [opener, onSeen],
  );
}
