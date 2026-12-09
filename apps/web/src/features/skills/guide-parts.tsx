/*
 * Skills in the Guide (contracts/skills.md, "UI contract"; Paper "Skills · Guide with Skills",
 * 3XP2-0, and "Skills · Guide · For Agents", 3YPA-0). Under each part, after what Otterflo
 * remembers: its skills, each with when agents use it, how often they did, where it came from and
 * its state, Edit (the skill page), New skill and Upload, and Recently changed at the top when
 * agents or imports changed some this week. For Agents shows the list as agents get it at start,
 * and each skill's SKILL.md.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { buttonVariants, Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, Copy01Icon, File02Icon, HugeiconsIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { GuideGroup, type GuideGroupSize } from "@/features/guide/guide-group";
import type { GuidePlace } from "@/features/memory/model";
import { canManageWorkspace } from "@/features/settings/permissions";
import { recentSkillsQuery, skillPartsQuery, skillQuery, skillsClient, useSkillsSettle } from "./api";
import { budgetLine, frontMatterLines, inList, LIST_MAX, listLine, tokensOf } from "./agents-list";
import { ImportDialog } from "./import-dialog";
import { authorName, lastUsed, skillsFor, skillTarget, usageLine } from "./model";
import { SourceMark, StateChip } from "./skill-bits";
import { SkillIcon } from "./skill-icon";
import type { Skill, SkillChange, SkillPart, SkillTarget } from "./types";

const EMPTY = "No skills yet. A skill tells agents how to do one kind of job, step by step. Make one, or save a chat that went well as a skill.";

const groupId = (place: GuidePlace) => (place.scope === "team" ? `skills:team:${place.teamId}` : `skills:${place.scope}`);

const targetOf = (place: GuidePlace): SkillTarget => (place.scope === "team" ? { scope: "team", teamId: place.teamId } : { scope: place.scope });

/** Whether a skill lives in a part of the Guide (a teamspace's part holds its projects'). */
function inPlace(skill: Pick<Skill, "scope" | "team">, place: GuidePlace): boolean {
  if (place.scope === "team") return (skill.scope === "team" || skill.scope === "project") && skill.team?.id === place.teamId;
  return skill.scope === place.scope;
}

/** "Skills" under a part: the workspace's, a teamspace's (its projects' after), or the person's own. */
export function PartSkills({
  workspaceId,
  workspaceName,
  place,
  canWrite,
  size = "section",
}: {
  workspaceId: string;
  workspaceName: string;
  place: GuidePlace;
  canWrite: boolean;
  size?: GuideGroupSize;
}) {
  const { workspace } = useActiveWorkspace();
  const parts = useQuery({ ...skillPartsQuery(workspaceId), retry: false });
  const recent = useQuery({ ...recentSkillsQuery(workspaceId), retry: false });
  const [importing, setImporting] = useState(false);
  const { own, projects } = skillsFor(parts.data?.parts, place);
  const count = own.length + projects.reduce((sum, group) => sum + group.skills.length, 0);
  const changes = (recent.data?.items ?? []).filter((change) => inPlace(change.skill, place));
  const card = size === "card";
  // A member on How we work can't add skills for everyone: they make one of their own to suggest.
  const member = place.scope === "workspace" && !canManageWorkspace(workspace.role);
  const target = targetOf(place);

  const aside = canWrite ? (
    <>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Upload or import a skill" onClick={() => setImporting(true)} />}>
          <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.75} />
        </TooltipTrigger>
        <TooltipContent>Upload a skill, or import one from GitHub</TooltipContent>
      </Tooltip>
      <Link {...at.newSkill()} search={target} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-link")}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
        New skill
      </Link>
    </>
  ) : member ? (
    <Link {...at.newSkill()} search={{ scope: "personal" }} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-link")}>
      Suggest a skill
    </Link>
  ) : null;

  // A server without skills yet (its routes answer 404): the Guide goes on without them.
  if (isApiError(parts.error, "not_found")) return null;
  return (
    <>
      <GuideGroup id={groupId(place)} icon={<SkillIcon className={card ? "size-3.5" : undefined} />} title="Skills" count={parts.isPending ? null : count} aside={aside} size={size}>
        {parts.isPending ? (
          <div className={cn("flex flex-col gap-2 py-2", card ? "pl-6.5" : "pl-7")} aria-busy="true">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 w-64" />
          </div>
        ) : parts.isError ? (
          <p className={cn("py-2 text-[13px] text-muted-foreground", card ? "pl-6.5" : "pl-7")}>Can't load the skills.</p>
        ) : (
          <>
            {changes.length > 0 ? <RecentlyChanged workspaceId={workspaceId} changes={changes} size={size} /> : null}
            {count === 0 ? (
              <p className={cn("py-2 pr-2 text-[13px] leading-[18px] text-muted-foreground/70", card ? "pl-6.5" : "pl-7")}>{EMPTY}</p>
            ) : (
              <>
                {own.map((skill) => (
                  <SkillRow key={skill.id} skill={skill} size={size} />
                ))}
                {projects.map((group) => (
                  <div key={group.project.id} className="flex flex-col">
                    <span className={cn("pt-2 pb-0.5 text-xs font-medium text-muted-foreground", card ? "pl-6.5" : "pl-7")}>{group.project.name}</span>
                    {group.skills.map((skill) => (
                      <SkillRow key={skill.id} skill={skill} size={size} />
                    ))}
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </GuideGroup>
      {/* Outside the group, so Upload works while the group is folded. */}
      <ImportDialog open={importing} onOpenChange={setImporting} target={target} way="upload" />
    </>
  );
}

/** One skill: its title, when agents use it, how often they did, where it came from, its state, and Edit. */
function SkillRow({ skill, size }: { skill: Skill; size: GuideGroupSize }) {
  const edit = (
    <Link {...skillTarget(skill)} className="shrink-0 text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline">
      Edit
    </Link>
  );
  if (size === "card") {
    return (
      <div className="flex flex-col gap-0.5 rounded-md pt-1.5 pr-1.5 pb-2 pl-6.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link {...skillTarget(skill)} className="min-w-0 truncate text-sm font-medium text-foreground outline-none hover:underline focus-visible:underline">
            {skill.title}
          </Link>
          <StateChip skill={skill} />
          <span className="flex-1" />
          {edit}
        </div>
        {skill.description ? <span className="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{skill.description}</span> : null}
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0">{usageLine(skill)}</span>
          <span aria-hidden>·</span>
          <SourceMark source={skill.source} />
        </span>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-3.5 rounded-md py-2 pr-2 pl-7 hover:bg-sidebar">
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <div className="flex min-w-0 items-center gap-2">
          <Link {...skillTarget(skill)} className="min-w-0 truncate text-sm font-medium text-foreground outline-none hover:underline focus-visible:underline">
            {skill.title}
          </Link>
          <StateChip skill={skill} />
        </div>
        <span className="truncate text-[13px] leading-[18px] text-muted-foreground">{skill.description ?? "No “use this when” yet, so agents don't list it."}</span>
      </div>
      <SourceMark source={skill.source} className="max-w-40 shrink-0" />
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">{usageLine(skill)}</span>
      <span className="w-7 shrink-0">{edit}</span>
    </div>
  );
}

/** "Claude Code for Alex improved Launch email: added "check image alt text" · 2h ago · Undo · Open". */
function RecentlyChanged({ workspaceId, changes, size }: { workspaceId: string; changes: SkillChange[]; size: GuideGroupSize }) {
  const settle = useSkillsSettle(workspaceId);
  const [undoing, setUndoing] = useState<string | null>(null);
  const undo = async (change: SkillChange) => {
    if (!change.previousVersion) return;
    setUndoing(change.skill.id + change.at);
    try {
      await skillsClient().restore(workspaceId, change.skill.id, change.previousVersion);
      toast.success(`Put ${change.skill.title} back as it was`);
      settle();
    } catch (error) {
      toast.error("Couldn't undo it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setUndoing(null);
    }
  };
  return (
    <section aria-label="Recently changed" className={cn("mb-1 flex flex-col gap-0.5 rounded-lg bg-sidebar px-2 py-1.5", size === "card" ? "ml-6.5" : "ml-7")}>
      <span className="px-0.5 pt-0.5 text-xs font-medium text-muted-foreground">Recently changed</span>
      {changes.slice(0, 3).map((change) => (
        <div key={change.skill.id + change.at} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 px-0.5 py-0.5 text-[13px] leading-[18px]">
          <span className="min-w-0 text-foreground">
            {authorName(change.by, true)} {changeVerb(change)} {change.skill.title}
            {change.reason ? `: ${change.reason}` : ""}
          </span>
          <span className="text-xs text-muted-foreground">· {lastUsed(change.at)}</span>
          {change.canUndo && change.previousVersion ? (
            <>
              <span className="text-xs text-muted-foreground">·</span>
              <button type="button" disabled={undoing !== null} onClick={() => void undo(change)} className="text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50">
                Undo
              </button>
            </>
          ) : null}
          <span className="text-xs text-muted-foreground">·</span>
          <Link {...skillTarget(change.skill)} className="text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline">
            Open
          </Link>
        </div>
      ))}
    </section>
  );
}

const changeVerb = (change: SkillChange) => (change.change === "improved" ? "improved" : change.change === "imported" ? "imported" : "made");

/** How many skills a part holds (the card's folded line); null while loading. */
export function usePartSkillsCount(workspaceId: string, place: GuidePlace): number | null {
  const parts = useQuery(skillPartsQuery(workspaceId));
  if (!parts.data) return null;
  const { own, projects } = skillsFor(parts.data.parts, place);
  return own.length + projects.reduce((sum, group) => sum + group.skills.length, 0);
}

// For Agents -----------------------------------------------------------------------------------

interface ListPart {
  key: string;
  title: string;
  source: string;
  skills: Skill[];
}

/** The parts as For Agents shows them: How we work, the person's teamspaces (projects folded in), Just for you. */
function listParts(parts: readonly SkillPart[], teams: readonly Team[]): ListPart[] {
  const result: ListPart[] = [{ key: "workspace", title: "How we work", source: "Every agent", skills: skillsFor(parts, { scope: "workspace" }).own }];
  for (const team of teams) {
    const { own, projects } = skillsFor(parts, { scope: "team", teamId: team.id });
    result.push({ key: team.id, title: team.name, source: `Agents working in ${team.name}`, skills: [...own, ...projects.flatMap((group) => group.skills)] });
  }
  result.push({ key: "personal", title: "Just for you", source: "Your agents only", skills: skillsFor(parts, { scope: "personal" }).own });
  return result.map((part) => ({ ...part, skills: part.skills.filter(inList) })).filter((part) => part.skills.length > 0);
}

/** For Agents: "Skills, as agents get them", each part's list as AGENTS.md has it. */
export function RawSkills({ workspaceId, workspaceName, teams }: { workspaceId: string; workspaceName: string; teams: readonly Team[] }) {
  const parts = useQuery({ ...skillPartsQuery(workspaceId), retry: false });
  const shown = listParts(parts.data?.parts ?? [], teams);
  const lines = shown.flatMap((part) => part.skills.map((skill) => listLine(skill, workspaceName)));
  const listed = Math.min(lines.length, LIST_MAX);
  const tokens = tokensOf(lines.slice(0, LIST_MAX).join("\n"));
  if (isApiError(parts.error, "not_found")) return null;
  return (
    <section aria-label="Skills, as agents get them" className="flex flex-col gap-3 pt-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex max-w-[460px] min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">Skills, as agents get them</h2>
          <p className="text-sm text-muted-foreground">At the start of a task an agent sees only each skill's name and its “use this when” line. It opens the full SKILL.md when the task matches.</p>
        </div>
        {parts.data && lines.length > 0 ? (
          <div className="flex w-44 flex-col items-end gap-1.5">
            <span className="text-xs whitespace-nowrap text-muted-foreground">{budgetLine(listed, tokens)}</span>
            <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-border-focus" style={{ width: `${Math.min(100, Math.round((tokens / 1000) * 100))}%` }} />
            </span>
          </div>
        ) : null}
      </div>
      {parts.isPending ? (
        <Skeleton className="h-20 rounded-xl" />
      ) : parts.isError ? (
        <p className="text-sm text-muted-foreground">Can't load the skills.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground/70">No skills yet, so agents get no list.</p>
      ) : (
        shown.map((part) => <RawSkillsPart key={part.key} workspaceId={workspaceId} workspaceName={workspaceName} part={part} />)
      )}
      <p className="text-xs text-muted-foreground">Claude Code, OpenCode and Codex find these in their own skills folders; other agents get them through Otterflo's list_skills and use_skill tools.</p>
    </section>
  );
}

function RawSkillsPart({ workspaceId, workspaceName, part }: { workspaceId: string; workspaceName: string; part: ListPart }) {
  const text = part.skills.map((skill) => listLine(skill, workspaceName)).join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`## Skills\n\n${text}\n`);
      toast.success(`Copied ${part.title}'s skills as agents get them`);
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <section aria-label={`${part.title} skills`} className="flex min-w-0 flex-col overflow-clip rounded-xl border border-border">
      <header className="flex min-h-10 items-center gap-2 border-b border-border bg-sidebar py-1.5 pr-2 pl-3.5">
        <span className="text-sm font-semibold text-foreground">{part.title}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{part.source}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {part.skills.length} {part.skills.length === 1 ? "skill" : "skills"}
        </span>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={`Copy ${part.title}'s skills`} onClick={() => void copy()} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Copy the list as agents get it</TooltipContent>
        </Tooltip>
      </header>
      <pre className="overflow-x-auto px-3.5 pt-3 pb-2 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-foreground">{text}</pre>
      <div className="flex flex-col px-2 pb-2">
        {part.skills.map((skill) => (
          <SkillFileRow key={skill.id} workspaceId={workspaceId} skill={skill} />
        ))}
      </div>
    </section>
  );
}

/** "Loads on use: Fernway/Skills/Launch email/SKILL.md with template.md, checklist.md", opening on its SKILL.md. */
function SkillFileRow({ workspaceId, skill }: { workspaceId: string; skill: Skill }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({ ...skillQuery(workspaceId, skill.id), enabled: open });
  const files = skill.files.map((file) => file.path).join(", ");
  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-left text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:bg-muted"
      >
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
        <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0">Loads on use:</span>
        <code className="min-w-0 truncate font-mono text-[11.5px] text-link">{`${skill.path.replace(/^\//, "")}/SKILL.md`}</code>
        {files ? <span className="min-w-0 truncate">with {files}</span> : null}
      </button>
      {open ? (
        detail.isPending ? (
          <Skeleton className="mx-2 my-2 h-16" />
        ) : detail.data ? (
          <div className="mx-1.5 mb-1.5 overflow-x-auto rounded-md bg-muted/60 px-3 py-2.5 font-mono text-[12px] leading-[18px] text-foreground">
            {Object.keys(detail.data.frontMatter).length > 0 ? (
              <>
                <div>---</div>
                {frontMatterLines(detail.data.frontMatter, detail.data.droppedKeys).map((line) => (
                  <div key={line.key} className={cn("flex flex-wrap items-baseline gap-x-2 whitespace-pre-wrap", line.dropped && "text-muted-foreground")}>
                    <span>{line.text}</span>
                    {line.dropped ? <span className="rounded-sm bg-background px-1 font-sans text-[11px]">Agents don't get this</span> : null}
                  </div>
                ))}
                <div>---</div>
                <div className="h-[18px]" />
              </>
            ) : null}
            <div className="whitespace-pre-wrap">{detail.data.instructions}</div>
          </div>
        ) : (
          <p className="px-3 py-2 text-xs text-muted-foreground">Can't read this skill.</p>
        )
      ) : null}
    </div>
  );
}
