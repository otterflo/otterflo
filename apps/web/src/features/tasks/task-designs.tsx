import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState, type ReactElement } from "react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { Add01Icon, ArrowUpRight01Icon, HugeiconsIcon, Unlink01Icon } from "@otterflo/ui/lib/icons";
import { openHere } from "@/features/chats/item-cards/item-card";
import { DesignImage } from "@/features/chats/item-cards/records/pictures";
import { filterDesigns, listDesigns } from "@/features/design/designs/list";
import { DesignNodeIcon } from "@/features/design/kinds/kind-icon";
import { DesignIcon } from "@/features/files/file-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { designChoices, newDesignName } from "./design-link-words";
import { taskDesignsQuery, useCreateLinkedDesign, useLinkDesign, useUnlinkDesign, type LinkedDesign } from "./design-links";
import { folderLabel } from "./format";
import type { TaskSummary } from "./types";

/*
 * A task's designs, a card for each with how it looks. Designs never live inside a task: they stay in
 * their folder, and the task points at them. A task without one says so nowhere; "Add a design" is among
 * its facts then (./task-facts.tsx).
 */

export function TaskDesigns({ task, folderPath, canChange }: { task: TaskSummary; /** The task's folder (`DesignPicker`). */ folderPath: string | null; canChange: boolean }) {
  const { workspace } = useActiveWorkspace();
  const designs = useQuery(taskDesignsQuery(workspace.id, task.id!));
  const id = useId();
  const linked = designs.data ?? [];
  if (!linked.length) return null;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <SectionTitle id={id} action={canChange ? <DesignPicker task={task} folderPath={folderPath} align="end" trigger={<RowButton label="Add a design" icon={Add01Icon} className="size-6" />} /> : undefined}>
        Designs
      </SectionTitle>
      <ul className="grid min-w-0 gap-2 @min-[640px]/page:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
        {linked.map((design) => (
          <li key={design.nodeId} className="min-w-0">
            <DesignCard design={design} taskId={task.id!} canChange={canChange} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DesignCard({ design, taskId, canChange }: { design: LinkedDesign; taskId: string; canChange: boolean }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const opener = useOpenItem();
  const unlink = useUnlinkDesign(workspace.id);
  const mark = <DesignNodeIcon nodeId={design.nodeId} className="size-6" />;
  const node = getNode(tree, design.nodeId);
  const item: OpenItem = node ? { kind: "node", node } : { kind: "design", design: { id: design.nodeId, name: design.name } };
  const open = () => opener.open(item);
  return (
    <ThingCard
      picture={node ? <DesignImage designId={design.nodeId} workspaceId={workspace.id} tree={tree} fallback={<span className="m-auto">{mark}</span>} fills /> : mark}
      icon={<DesignNodeIcon nodeId={design.nodeId} className="size-3.5" />}
      title={design.name}
      note={folderLabel(design.path.slice(0, design.path.lastIndexOf("/")))}
      render={<a href={opener.href(item)} onClick={(event) => openHere(event, open)} />}
      menu={
        canChange ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowButton label={`More for ${design.name}`} />} />
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={open}>
                <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
                Open
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => unlink.mutate({ taskId, designNodeId: design.nodeId })}>
                <HugeiconsIcon icon={Unlink01Icon} strokeWidth={1.5} />
                Unlink
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : undefined
      }
    />
  );
}

/** As many as fit a list one can look through. The rest is a word away. */
const MOST_CHOICES = 50;

interface PickerProps {
  task: TaskSummary;
  /** Its project's folder, or its team folder. */
  folderPath: string | null;
  /** One was made or linked. */
  onDone?: () => void;
}

/** One more design for a task: a new one, made at the top of the task's folder, or one that is there already, those in that folder first. */
export function DesignPicker({ trigger, align = "start", onDone, ...props }: PickerProps & { trigger: ReactElement; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const done = () => {
    setOpen(false);
    onDone?.();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align={align} className="w-80 max-w-[calc(100vw-32px)] gap-0 overflow-hidden p-0" aria-label="Add a design">
        <DesignChoices {...props} onDone={done} />
      </PopoverContent>
    </Popover>
  );
}

function DesignChoices({ task, folderPath, onDone }: PickerProps & { onDone: () => void }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const opener = useOpenItem();
  const taskId = task.id!;
  const designs = useQuery(taskDesignsQuery(workspace.id, taskId));
  const create = useCreateLinkedDesign(workspace.id);
  const link = useLinkDesign(workspace.id);
  const [query, setQuery] = useState("");
  const words = query.trim();
  const choices = useMemo(() => {
    const linked = new Set((designs.data ?? []).map(({ nodeId }) => nodeId));
    return designChoices(filterDesigns(listDesigns(tree), query), folderPath, linked).slice(0, MOST_CHOICES);
  }, [tree, query, folderPath, designs.data]);
  const makeOne = () =>
    create
      .mutateAsync({ taskId, name: newDesignName(task.title) })
      .then(({ design }) => {
        onDone();
        opener.open({ kind: "design", design: { id: design.nodeId, name: design.name } });
      })
      // It said so already.
      .catch(() => undefined);
  const linkOne = (nodeId: string) => {
    link.mutate({ taskId, design: nodeId });
    onDone();
  };
  return (
    <Command resetKey={query} className="flex max-h-80 flex-col">
      <CommandInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a design" aria-label="Find a design" autoFocus />
      <CommandList>
        {words ? null : (
          <CommandItem value="new" icon={<HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />} disabled={create.isPending} onSelect={() => void makeOne()}>
            {create.isPending ? "Making it…" : "New design"}
          </CommandItem>
        )}
        {choices.map(({ node, stem, folderPath }) => (
          <CommandItem
            key={node.id}
            value={node.id}
            icon={<DesignIcon className="size-4" />}
            meta={<span className="max-w-32 truncate">{folderPath.split("/").filter(Boolean).at(-1) ?? ""}</span>}
            onSelect={() => linkOne(node.id)}
          >
            <span className="truncate">{stem}</span>
          </CommandItem>
        ))}
        {words && choices.length === 0 ? <CommandEmpty>No design matches “{words}”</CommandEmpty> : null}
      </CommandList>
    </Command>
  );
}
