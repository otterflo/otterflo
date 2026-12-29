import { useNavigate } from "@tanstack/react-router";
import { useCallback, type MouseEvent } from "react";
import { openHistoryAt } from "@/features/changes/use-thing-history";
import { openHere } from "@/features/chats/item-cards/item-card";
import { filesStore } from "@/features/files/files-store";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pathIn } from "@/lib/links";
import { openingHref } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import type { Lead } from "./leads";

/** What a link in History is: where it points, for a new tab and for copying, and what a click on it does. */
export interface HistoryLink {
  href: string;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}

export type LinkTo = (lead: Lead) => HistoryLink;

/** History's links. Following one says that the person looked at it (`onSeen`). */
export function useLinks(onSeen: () => void): LinkTo {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const navigate = useNavigate();
  return useCallback(
    (lead) => {
      const follow = () => {
        onSeen();
        if ("page" in lead) return void navigate(lead.page);
        if (lead.version) filesStore(workspace.id).openHistory(lead.version.nodeId, lead.version.version);
        if (lead.moment) openHistoryAt(lead.moment.thing, lead.moment.at);
        opener.open(lead.item);
      };
      return { href: hrefOf(lead, workspace.slug, opener.opening), onClick: (event) => openHere(event, follow) };
    },
    [workspace.id, workspace.slug, opener, navigate, onSeen],
  );
}

function hrefOf(lead: Lead, slug: string, opening: ReturnType<typeof useOpenItem>["opening"]): string {
  if ("page" in lead) return pathIn(slug, lead.page);
  const there = opening(lead.item);
  // A file's own address can name a version of it. A task's can't.
  const isFile = there.how === "go" && there.activity === "files" && there.file === lead.version?.nodeId;
  return openingHref(slug, isFile ? { ...there, search: { ...there.search, version: String(lead.version!.version) } } : there);
}
