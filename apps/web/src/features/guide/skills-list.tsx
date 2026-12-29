import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AskButton } from "@otterflo/ui/components/ask-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { PageRow, UNDER_BUTTONS } from "@otterflo/ui/components/page-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { PlusSignIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import type { GuidePlace } from "@/features/memory/model";
import { canManageWorkspace } from "@/features/settings/permissions";
import { skillPartsQuery } from "@/features/skills/api";
import { skillsFor, skillTarget, stateChip, usageLine } from "@/features/skills/model";
import type { Skill, SkillTarget } from "@/features/skills/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { rowTime } from "@/lib/time";
import { aboutSkill } from "./about-guide";
import { useAskAbout } from "./asked";
import { GuideSection, Nothing, SectionLink, useRows } from "./guide-section";
import { skillDay, skillsNewestFirst, skillWho } from "./model";

/*
 * The skills of one place in the Guide: a row leads to the skill's page, which has when agents use it, how
 * often they did and its text. The newest two show, and the rest on demand.
 */

const EMPTY = "No skills yet. A skill tells agents how to do one kind of job, step by step.";

export const skillTargetOf = (place: GuidePlace): SkillTarget => (place.scope === "team" ? { scope: "team", teamId: place.teamId } : { scope: place.scope });

export function useSkillPlace(place: GuidePlace) {
  const { workspace } = useActiveWorkspace();
  const parts = useQuery({ ...skillPartsQuery(workspace.id), retry: false });
  return { ...skillsFor(parts.data?.parts, place), loaded: parts.data !== undefined, failed: parts.isError, isOn: !isApiError(parts.error, "not_found") };
}

/** New skill in a part without a heading for its skills: Just for you. */
export function NewSkillLink({ place }: { place: GuidePlace }) {
  const { isOn } = useSkillPlace(place);
  if (!isOn) return null;
  return (
    <SectionLink icon={PlusSignIcon} {...at.newSkill()} search={skillTargetOf(place)}>
      New skill
    </SectionLink>
  );
}

/** "Skills", with New skill, or for a member of the workspace a way to suggest one of their own. A server without skills has no such part. */
export function SkillsSection({ place, canWrite }: { place: GuidePlace; canWrite: boolean }) {
  const { workspace } = useActiveWorkspace();
  const { own, projects, loaded, failed, isOn } = useSkillPlace(place);
  if (!isOn) return null;
  const isMember = place.scope === "workspace" && !canManageWorkspace(workspace.role);
  const isEmpty = loaded && own.length === 0 && projects.length === 0;
  return (
    <GuideSection
      title="Skills"
      ends={isEmpty || failed ? "words" : "rows"}
      action={
        canWrite || isMember ? (
          <SectionLink icon={PlusSignIcon} {...at.newSkill()} search={canWrite ? skillTargetOf(place) : { scope: "personal" }}>
            {canWrite ? "New skill" : "Suggest a skill"}
          </SectionLink>
        ) : null
      }
    >
      {failed ? <Nothing>Can't load the skills.</Nothing> : !loaded ? <SkillSkeletons /> : isEmpty ? <Nothing>{EMPTY}</Nothing> : <SkillRows own={own} projects={projects} />}
    </GuideSection>
  );
}

/** A place's skills, then its projects' under their names. */
export function SkillRows({ own, projects = [] }: { own: readonly Skill[]; projects?: readonly { project: { id: string; name: string }; skills: readonly Skill[] }[] }) {
  return (
    <>
      <Rows skills={own} />
      {projects.map(({ project, skills }) => (
        <div key={project.id} className="flex flex-col pt-2">
          <h3 className="pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">{project.name}</h3>
          <Rows skills={skills} />
        </div>
      ))}
    </>
  );
}

function Rows({ skills }: { skills: readonly Skill[] }) {
  const now = new Date(useNow(60_000));
  const rows = useRows(skillsNewestFirst(skills));
  return (
    <>
      <div ref={rows.list} className="flex flex-col">
        {rows.shown.map((skill) => (
          <SkillRow key={skill.id} skill={skill} now={now} />
        ))}
      </div>
      {rows.more}
    </>
  );
}

function SkillRow({ skill, now }: { skill: Skill; now: Date }) {
  const chip = stateChip(skill);
  const asking = useAskAbout(skill.id, (page) => aboutSkill(page, skill));
  return (
    <PageRow
      lead={<ColorIcon name={ROLE_DRAWINGS.skill} size={20} />}
      title={skill.title}
      titleClassName="leading-[22px]"
      pointed={asking?.pointed}
      render={<Link {...skillTarget(skill)} />}
      side={
        <>
          {chip ? <Tag tone={skill.state === "held" && skill.canEdit ? "amber" : "gray"}>{chip.label}</Tag> : null}
          <span title={[skill.description?.trim(), usageLine(skill, now)].filter(Boolean).join("\n")} className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="max-w-40 truncate">{skillWho(skill.source)}</span>
            <span className={cn("min-w-14 text-right whitespace-nowrap", asking && UNDER_BUTTONS)}>{rowTime(skillDay(skill), now)}</span>
          </span>
        </>
      }
      buttons={asking ? <AskButton place="line" className="pointer-coarse:hidden" onAsk={asking.ask} /> : null}
      buttonsAt="over"
      className="min-h-11 border-b border-line-subtle px-0"
    />
  );
}

function SkillSkeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col">
      {["w-52", "w-40"].map((width) => (
        <div key={width} className="flex h-11 items-center gap-3 border-b border-line-subtle">
          <Skeleton className="size-5" />
          <Skeleton className={`h-2.5 ${width}`} />
        </div>
      ))}
    </div>
  );
}
