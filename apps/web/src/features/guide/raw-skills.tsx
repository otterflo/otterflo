import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, ArrowRight01Icon, Copy01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FileIcon } from "@/features/files/file-icon";
import { budgetLine, frontMatterLines, inList, LIST_MAX, listLine, tokensOf } from "@/features/skills/agents-list";
import { skillPartsQuery, skillQuery } from "@/features/skills/api";
import { skillsFor } from "@/features/skills/model";
import type { Skill, SkillPart } from "@/features/skills/types";
import type { Team } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";

/*
 * The skills as agents get them at the start of a task (contracts/skills.md, "UI contract"): one line for
 * each, and a skill's whole SKILL.md behind its row.
 */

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
          <h2 className="text-md font-semibold text-foreground">Skills, as agents get them</h2>
          <p className="text-sm text-muted-foreground">At the start of a task an agent sees only each skill's name and its “use this when” line. It opens the full SKILL.md when the task matches.</p>
        </div>
        {parts.data && lines.length > 0 ? (
          <div className="flex w-44 flex-col items-end gap-1.5">
            <span className="text-xs whitespace-nowrap text-muted-foreground">{budgetLine(listed, tokens)}</span>
            <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-meter-track">
              <span className="block h-full rounded-full bg-line-number" style={{ width: `${Math.min(100, Math.round((tokens / 1000) * 100))}%` }} />
            </span>
          </div>
        ) : null}
      </div>
      {parts.isPending ? (
        <Skeleton className="h-20 rounded-xl" />
      ) : parts.isError ? (
        <p className="text-sm text-muted-foreground">Can't load the skills.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No skills yet, so agents get no list.</p>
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
    <section aria-label={`${part.title} skills`} className="flex min-w-0 flex-col overflow-clip rounded-xl border border-line-raised">
      <header className="flex min-h-10 items-center gap-2 border-b border-border bg-muted py-1.5 pr-2 pl-3.5">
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
        className="flex min-h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-left text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
        <FileIcon name="SKILL.md" className="size-3.5" />
        <span className="shrink-0">Loads on use:</span>
        <code className="min-w-0 truncate text-link">{`${skill.path.replace(/^\//, "")}/SKILL.md`}</code>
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
