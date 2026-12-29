import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Suspense, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Alert02Icon, ArrowDown01Icon, HugeiconsIcon, Message01Icon, Upload04Icon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import { api } from "@/lib/api";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyPart } from "@/lib/lazy-part";
import type { TreeNode } from "@/lib/tree/tree-state";
import { chatsListQuery } from "@/features/chats/api";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { TASK_COLUMN } from "@/features/tasks/task-layout";
import { Strip } from "@/features/tools/strip";
import { skillsClient, useSkillsSettle } from "./api";
import { ImportDialog } from "./import-dialog";
import { descriptionHint, isUntitledTitle, lastUsed, SKILL_TEMPLATE, skillTarget } from "./model";
import { Findings, findingsOf, SkillFacts } from "./skill-facts";
import { SkillFiles } from "./skill-files";
import type { SkillSaver, SaverState } from "./skill-saver";
import { StateTag } from "./skill-bits";
import { WordsField } from "./skill-words";
import { recentChats } from "./start-from";
import type { SkillDetail } from "./types";

const PageEditor = lazyPart(() => import("@/features/files/editor/page/page-editor"));

/*
 * A skill as a page of text: its title with the switch that gives it to agents, when to use it and
 * what is known of it, then its words in the editor every page has, and the files beside them. Its
 * front matter is never here: the server writes the name and the description, and keeps the rest.
 * Everything saves a moment after it was typed (./skill-saver.ts).
 */

/** The SKILL.md the editor's links and pictures start from, made up from its path: for a skill without a folder. */
export function skillFileNode(skill: SkillDetail): TreeNode {
  return {
    id: `skill-file:${skill.id}`,
    name: "SKILL.md",
    kind: "file",
    parentId: null,
    rootId: skill.id,
    path: `${skill.path}/SKILL.md`,
    size: skill.instructions.length,
    // Its versions aren't a file's: with a higher one the editor would ask storage what changed last.
    version: 1,
    mediaType: "text/markdown",
    contentHash: null,
    createdAt: skill.updatedAt,
    updatedAt: skill.updatedAt,
    updatedBy: skillAuthor(skill),
  } as unknown as TreeNode;
}

/** Who changed it last, as a file says it. */
export const skillAuthor = ({ updatedBy }: Pick<SkillDetail, "updatedBy">) =>
  ({ userId: updatedBy?.userId ?? "", name: updatedBy?.name ?? "Someone", agent: updatedBy?.agent ?? null }) as TreeNode["updatedBy"];

export function SkillBody({
  skill,
  file,
  saver,
  state: { shown, status },
  focusTitle,
  onOpenSource,
}: {
  skill: SkillDetail;
  file: TreeNode | null;
  saver: SkillSaver;
  state: SaverState;
  /** A skill that was just made opens with its title selected. */
  focusTitle: boolean;
  onOpenSource: () => void;
}) {
  const page = useRef<HTMLDivElement>(null);
  const [made] = useState(() => skillFileNode(skill));
  const toText = () => page.current?.querySelector<HTMLElement>(".ProseMirror")?.focus();
  return (
    <div ref={page} className="@container/page flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <header className={cn(TASK_COLUMN, "flex flex-col pt-5")}>
        {status === "clash" ? <Clash saver={saver} /> : null}
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 py-0.5">
            <WordsField
              label="Skill title"
              value={shown.title}
              canEdit={skill.canEdit}
              maxLength={120}
              placeholder="Untitled skill"
              selected={focusTitle}
              onChange={(title) => saver.change({ title })}
              onEnter={toText}
              onLeave={() => void saver.flush()}
              className="text-[26px] leading-8 font-semibold tracking-[-0.02em]"
            />
          </div>
          <OnOff skill={skill} />
        </div>
        <When skill={skill} words={shown.description ?? ""} saver={saver} />
        <div className="pt-2">
          <SkillFacts skill={skill} />
        </div>
        {skill.state === "held" ? <Held skill={skill} /> : null}
        {skill.canEdit && isUntitledTitle(shown.title) && skill.usedTimes === 0 ? <StartFrom skill={skill} /> : null}
      </header>
      <div className="flex shrink-0 flex-col pt-[22px]">
        <Suspense
          fallback={
            <div className={TASK_COLUMN}>
              <Skeleton className="h-48" />
            </div>
          }
        >
          <PageEditor
            node={file ?? made}
            value={shown.instructions}
            editable={skill.canEdit}
            followed
            onChange={(instructions) => saver.change({ instructions })}
            onSaveNow={() => void saver.flush()}
            onOpenSource={onOpenSource}
            placeholderText={{ heading: "A heading", paragraph: "Write the steps, or type / for blocks and @ for tasks and files" }}
          />
        </Suspense>
      </div>
      <div className={cn(TASK_COLUMN, "pt-7 pb-16")}>
        <SkillFiles skill={skill} />
      </div>
    </div>
  );
}

/** Two people wrote in the same words. Both are there until this person says which stay. */
function Clash({ saver }: { saver: SkillSaver }) {
  const showTheirs = () => {
    const mine = saver.showTheirs();
    toast("This is what they wrote", { description: "Yours is gone from the page.", duration: 10_000, action: { label: "Put mine back", onClick: () => saver.change(mine) } });
  };
  return (
    <Strip
      role="status"
      icon={UserMultipleIcon}
      className="mb-4"
      action={
        <>
          <Button size="sm" variant="ghost" onClick={showTheirs}>
            Show theirs
          </Button>
          <Button size="sm" variant="outline" onClick={() => void saver.keepMine()}>
            Keep mine
          </Button>
        </>
      }
    >
      Someone changed this skill while you wrote. Your words are here, but not saved.
    </Strip>
  );
}

/** Turns it on and off for agents. On is also the yes to a skill its check holds. */
function useOnOff(skill: SkillDetail) {
  const { workspace } = useActiveWorkspace();
  const settle = useSkillsSettle(workspace.id);
  return useMutation({
    mutationFn: (on: boolean) => (on ? skillsClient().turnOn(workspace.id, skill.id) : skillsClient().turnOff(workspace.id, skill.id)),
    onSuccess: ({ state, title }) => toast.success(`${title} is ${state === "on" ? "on" : "off"}`, { description: state === "on" ? "Agents can use it from their next start." : "Agents stop using it now." }),
    onError: (error) => toast.error("Couldn't change it", { description: error.message }),
    onSettled: settle,
  });
}

function OnOff({ skill }: { skill: SkillDetail }) {
  const onOff = useOnOff(skill);
  const isOn = skill.state === "on";
  return (
    <div className="flex h-9 shrink-0 items-center gap-2.5 pl-2 text-sm text-muted-foreground">
      {skill.state === "held" ? <StateTag skill={skill} /> : isOn ? "On" : "Off"}
      {skill.canEdit ? <Switch aria-label="On" checked={isOn} disabled={onOff.isPending} onCheckedChange={(on) => onOff.mutate(on)} /> : null}
    </div>
  );
}

/** "Use this when…": the line agents pick a skill by. */
function When({ skill, words, saver }: { skill: SkillDetail; words: string; saver: SkillSaver }) {
  const hint = descriptionHint(words);
  if (!skill.canEdit && !words) return null;
  return (
    <>
      <WordsField
        label="Use this when"
        value={words}
        canEdit={skill.canEdit}
        maxLength={1024}
        placeholder="Use this when…"
        onChange={(description) => saver.change({ description })}
        onEnter={() => (document.activeElement as HTMLElement | null)?.blur()}
        onLeave={() => void saver.flush()}
        className="pt-1 text-[15px] leading-[22px]"
      />
      {hint && skill.canEdit ? <p className="pt-0.5 text-[13px] leading-[18px] text-muted-foreground">{hint}</p> : null}
    </>
  );
}

/** Why agents don't get it yet, with everything the check held it for. */
function Held({ skill }: { skill: SkillDetail }) {
  const onOff = useOnOff(skill);
  const held = findingsOf(skill).filter((finding) => finding.severity === "held");
  return (
    <Strip
      role="note"
      icon={Alert02Icon}
      className="mt-4"
      action={
        skill.canEdit ? (
          <Button size="sm" variant="outline" loading={onOff.isPending} onClick={() => onOff.mutate(true)}>
            Turn on anyway
          </Button>
        ) : null
      }
    >
      <p className="pb-1 font-medium">Agents don't get it until someone has looked at this:</p>
      <Findings findings={held.length ? held : findingsOf(skill)} />
    </Strip>
  );
}

/** A new skill's quiet start: a chat that went well, whose agent writes this skill from it, or one that is there already. */
function StartFrom({ skill }: { skill: SkillDetail }) {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const beside = useChatBeside();
  const settle = useSkillsSettle(workspace.id);
  const chats = useQuery(chatsListQuery(workspace.id));
  const recent = recentChats(chats.data ?? [], me.user.id, 6);
  const [importing, setImporting] = useState(false);

  const fromChat = async (chat: Chat) => {
    try {
      await api.postMessage(chat.id, {
        content: `Save what we did here as a skill. Write it into the skill I just made for it, ${skill.name} (${skill.path}): its title, its "use this when" line and the steps.`,
        agent: { id: chat.agentId ?? BUILT_IN_AGENT_ID },
      });
      beside.show(chat.id);
    } catch (error) {
      toast.error("Couldn't ask the chat's agent", { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <div className="-mx-2 flex flex-wrap items-center gap-x-1 gap-y-1 pt-3 text-sm text-muted-foreground">
      <span className="px-2">Or start from</span>
      {recent.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" />}>
            <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} data-icon="inline-start" />
            A chat that went well
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Its agent writes this skill from the chat</DropdownMenuLabel>
              {recent.map((chat) => (
                <DropdownMenuItem key={chat.id} onClick={() => void fromChat(chat)}>
                  <span className="min-w-0 flex-1 truncate">{chat.title?.trim() || "New chat"}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">{lastUsed(chat.updatedAt)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Button variant="ghost" onClick={() => setImporting(true)}>
        <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} data-icon="inline-start" />
        GitHub or a file
      </Button>
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        target={{ scope: skill.scope, teamId: skill.team?.id, projectId: skill.project?.id }}
        onImported={(result) => {
          const first = result.skills[0];
          if (!first) return;
          // The untitled skill made for this is left over, and goes. One that someone wrote in stays.
          const isLeftOver = !skill.description && skill.instructions.trim() === SKILL_TEMPLATE.trim();
          void (isLeftOver ? skillsClient().remove(workspace.id, skill.id) : Promise.resolve())
            .catch(() => undefined)
            .finally(() => {
              settle();
              void navigate(skillTarget(first));
            });
        }}
      />
    </div>
  );
}
