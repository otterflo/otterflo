import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import type { MessageAboutRead } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { fileRole } from "@/features/files/display-name";
import { itemTitleOf } from "@/features/files/item-titles";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { useOpenItem } from "@/shell/use-open-item";
import { aboutItem, aboutThing, partWords, type AboutThing } from "./about-words";
import { openHere } from "./item-cards/item-card";
import { pointAgain } from "./point-again";

const ICONS: Record<Exclude<AboutThing["kind"], "node" | "table">, ColorIconName> = {
  task: "tasks",
  project: "project",
  routine: "routines",
  account: "plugins",
  database: "database",
  repo: "repo",
  pull: "git",
  branch: "git",
  chat: "chats",
  approval: "inbox",
  guide: ROLE_DRAWINGS.memory,
};

/**
 * What a message was about, small, over its words: "roadmap · The last line". A click opens it and
 * points at that part again (./point-again.ts). Nothing at all when the message says none, or when the
 * reader can't open what it was about.
 */
export function AboutMark({ about, chatId, className }: { about: MessageAboutRead | null | undefined; chatId: string; className?: string }) {
  const thing = aboutThing(about);
  return thing ? <Mark thing={thing} chatId={chatId} className={className} /> : null;
}

function Mark({ thing, chatId, className }: { thing: AboutThing; chatId: string; className?: string }) {
  const tree = useTreeState();
  const { href, open } = useOpenItem();
  const node = thing.kind === "node" ? getNode(tree, thing.id) : undefined;
  const item = aboutItem(thing);
  // A file by the name the app has for it now, as its card and its tab say.
  const name = node ? itemTitleOf(node, tree) : thing.name;
  const words = [name, partWords(thing.parts)].filter(Boolean).join(" · ");
  const role = node ? fileRole(node, tree) : "file";
  const icon: ReactNode =
    thing.kind === "node" ? (
      <ItemIcon nodeId={node ? iconNodeId(node, role) : thing.id} size="xs" fallback={<NodeIcon name={node?.name ?? thing.name} mediaType={node?.mediaType} role={role} nodeId={node?.id} className="size-3.5" />} />
    ) : thing.kind === "table" ? (
      <WorkspaceIcon kind="table" size={14} />
    ) : (
      <ColorIcon name={ICONS[thing.kind]} size={14} />
    );
  const inside = (
    <>
      <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="sr-only">About </span>
      <span {...CUT} className="truncate">
        {words}
      </span>
    </>
  );
  const row = "flex min-w-0 items-center gap-1.5 rounded-sm outline-none";
  return (
    <div data-about={thing.kind} className={cn("flex max-w-full min-w-0 text-[12px] leading-4 text-muted-foreground", QUIET_LINKS, TALL_LINKS, className)}>
      {item ? (
        <a
          href={href(item, { chat: chatId })}
          className={row}
          onPointerEnter={showCutText}
          onClick={(event) =>
            openHere(event, () => {
              pointAgain(thing);
              open(item, { chat: chatId });
            })
          }
        >
          {inside}
        </a>
      ) : (
        <span className={row} onPointerEnter={showCutText}>
          {inside}
        </span>
      )}
    </div>
  );
}
