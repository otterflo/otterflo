import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { CheckmarkBadge01Icon } from "@otterflo/ui/lib/icons";
import { usePointedAt } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { aboutGuide, aboutSkill } from "@/features/guide/about-guide";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useView } from "@/lib/theme/view";
import { categoryWord, madeLine, placeWords, skillKind, weekLine } from "./catalog";
import { skillTarget, whenLine } from "./model";
import { PlaceIcon, StateTag } from "./skill-bits";
import type { Skill } from "./types";

/**
 * The skills a workspace has, as far as this person can open them, a row each: what it is for, where it
 * lives, how much it was used this week, and how it stands when it isn't plainly on. With More detail on also
 * where it comes from. `most` shows only the first ones, with a way to all of them.
 */
export function AddedSkills({ skills, most, onSeeAll }: { skills: readonly Skill[]; most?: number; onSeeAll?: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const detailed = useView() === "detailed";
  const [askedId, setAskedId] = useState<string | null>(null);
  const asked = skills.find((skill) => skill.id === askedId);
  usePointedAt(asked ? { ...aboutSkill(aboutGuide(null), asked), onClear: () => setAskedId(null) } : null);
  const isCut = most !== undefined && skills.length > most;
  // What waits for this person comes first, so it is never behind "See all".
  const waits = (skill: Skill) => Number(skill.state === "held" && skill.canEdit);
  const rows = [...skills].sort((a, b) => waits(b) - waits(a));

  return (
    <section aria-labelledby="added-skills" className="pt-6">
      <SectionTitle
        id="added-skills"
        note={skills.length.toLocaleString("en-US")}
        action={
          isCut ? (
            <button type="button" onClick={onSeeAll} className="outline-none">
              See all {skills.length.toLocaleString("en-US")}
            </button>
          ) : null
        }
      >
        Added in {workspace.name}
      </SectionTitle>
      <ul role="list">
        {(isCut ? rows.slice(0, most) : rows).map((skill) => (
          <li key={skill.id} data-skill={skill.id} className="-mx-2 px-2 [contain-intrinsic-block-size:auto_54px] [content-visibility:auto]">
            <ListRow
              title={skill.title}
              picture={<ColorIcon name={ROLE_DRAWINGS.skill} size={22} />}
              note={[whenLine(skill.description) || null, detailed ? madeLine(skill, me.user.id) : null, detailed ? categoryWord(skill.catalog?.category) : null]}
              tags={
                <>
                  <StateTag skill={skill} />
                  {skillKind(skill) === "verified" ? (
                    <Tag tone="gray" icon={CheckmarkBadge01Icon}>
                      Verified
                    </Tag>
                  ) : null}
                </>
              }
              place={{ name: placeWords(skill), icon: <PlaceIcon scope={skill.scope} team={teams?.find((team) => team.id === skill.team?.id)} size={14} /> }}
              // One that agents don't get isn't used. It keeps the room, so the folders stand under each other.
              time={skill.state === "on" ? weekLine(skill) : "\u00a0"}
              pointed={skill.id === askedId}
              render={<Link {...skillTarget(skill)} />}
              onAsk={() => {
                setAskedId(skill.id === askedId ? null : skill.id);
                if (skill.id !== askedId) bringChat();
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
