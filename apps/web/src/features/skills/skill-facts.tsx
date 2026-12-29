import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Fact } from "@otterflo/ui/components/fact";
import { FactList } from "@otterflo/ui/components/fact-list";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Alert02Icon, ArrowRight01Icon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useView } from "@/lib/theme/view";
import { childrenOf, nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useFileActions } from "@/features/files/use-file-actions";
import { skillUsesQuery } from "./api";
import { categoryTitle, madeLine, placeWords, skillCategory } from "./catalog";
import { lastUsed, listed, sourceLine, usageLine } from "./model";
import type { SkillPlace } from "./places";
import { PlaceIcon, useSkillPlaces } from "./skill-bits";
import type { SkillDetail, SkillFinding, SkillUse } from "./types";

/*
 * What is known of a skill, in one line under its title: where it lives, how often agents used it and
 * what its check found. The rest is a click away in More.
 */

export function SkillFacts({ skill }: { skill: SkillDetail }) {
  const { me } = useActiveWorkspace();
  const isDetailed = useView() === "detailed";
  const found = findingsOf(skill);
  const made = isDetailed ? madeLine(skill, me.user.id) : null;
  return (
    <div data-slot="skill-facts" className="flex flex-wrap items-center gap-x-[18px] gap-y-1">
      <PlaceFact skill={skill} />
      {skill.usedTimes > 0 ? (
        <Opens fact={<Fact>{usageLine(skill)}</Fact>} label={`Where agents used ${skill.title}`}>
          <Uses skill={skill} />
        </Opens>
      ) : (
        <Fact still tone="quiet">
          Not used yet
        </Fact>
      )}
      {/* A skill that is held says it above, in full. */}
      {found.length > 0 && skill.state !== "held" ? (
        <Opens fact={<Fact icon={Alert02Icon}>{found.length === 1 ? "1 thing to look at" : `${found.length} things to look at`}</Fact>} label="What the check found">
          <Findings findings={found} />
        </Opens>
      ) : null}
      {made ? (
        <Fact still tone="quiet">
          {made}
        </Fact>
      ) : null}
      <Opens
        fact={
          <Fact tone="quiet" end={ArrowRight01Icon}>
            More
          </Fact>
        }
        label="More about this skill"
      >
        <MoreFacts skill={skill} />
      </Opens>
    </div>
  );
}

export const findingsOf = (skill: Pick<SkillDetail, "findings" | "scan">): SkillFinding[] => (skill.findings.length ? skill.findings : skill.scan.findings);

function Opens({ fact, label, children }: { fact: React.ReactElement; label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger render={fact} />
      <PopoverContent align="start" aria-label={label} className="max-h-96 w-[360px] max-w-[calc(100vw-32px)] overflow-y-auto px-4 py-3.5">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** What is known of a skill besides. */
export function MoreFacts({ skill }: { skill: SkillDetail }) {
  const { source, catalog } = skill;
  const from = source.importedFrom;
  const category = skillCategory(skill);
  const line = sourceLine(source);
  const [word, rest] = /^(Made by|Uploaded by|Imported from|Added from|Copied from) (.+)$/s.exec(line)?.slice(1) ?? ["Made by", line];
  return (
    <FactList
      rows={[
        {
          label: word!,
          value:
            from?.kind === "github" && from.url ? (
              <a href={from.url} target="_blank" rel="noreferrer" className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
                {rest}
              </a>
            ) : (
              rest
            ),
        },
        { label: "Based on", value: catalog && !catalog.verified && catalog.title },
        { label: "Category", value: category && categoryTitle(category) },
        { label: "Agents call it", value: skill.name },
        { label: "Checked", value: findingsOf(skill).length === 0 && "Nothing found" },
        { label: "Left out", value: skill.droppedKeys.length > 0 && `${listed(skill.droppedKeys)}. The run's rules decide.` },
      ]}
    />
  );
}

/** What a check found, each with where. */
export function Findings({ findings }: { findings: readonly SkillFinding[] }) {
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {findings.map((finding, index) => (
        <li key={index} className="min-w-0 wrap-anywhere">
          {finding.message}
          {finding.path ? <span className="block text-[13px] leading-[18px] text-muted-foreground">{finding.line ? `${finding.path}, line ${finding.line}` : finding.path}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// Where it lives --------------------------------------------------------------------------------

const placeKey = (skill: Pick<SkillDetail, "scope" | "team">) => (skill.scope === "personal" ? "personal" : `team:${skill.team?.id ?? ""}`);
const placeName = (place: SkillPlace) => place.label.replace(/ › Skills$/, "");

/** The folder it is in, and for who can change it the ones it can move to. The workspace's own stay where they are. */
function PlaceFact({ skill }: { skill: SkillDetail }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const tree = useTreeState();
  const places = useSkillPlaces().filter((place) => place.target.scope !== "workspace");
  const move = useMove(skill);
  const folder = nodeAtPath(tree, skill.path);
  const team = skill.team ? teams.data?.find((each) => each.id === skill.team?.id) : null;
  const canMove = skill.canEdit && skill.scope !== "workspace" && folder !== undefined && places.length > 1;
  const words = skill.scope === "workspace" ? `Everyone in ${workspace.name}` : placeWords(skill);
  const fact = (
    <Fact still={!canMove} icon={<PlaceIcon scope={skill.scope} team={team} />} aria-label={canMove ? `Lives in ${words}. Move it` : undefined}>
      {words}
    </Fact>
  );
  if (!canMove) return fact;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={fact} />
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Move to</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={skill.scope === "project" ? "" : placeKey(skill)}
            onValueChange={(key: string) => {
              const place = places.find((each) => each.key === key);
              if (place) void move(place);
            }}
          >
            {places.map((place) => (
              <DropdownMenuRadioItem key={place.key} value={place.key} closeOnClick>
                <PlaceIcon scope={place.target.scope} team={place.team} />
                <span className="min-w-0 truncate">{placeName(place)}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Moves its folder into another team folder's Skills, or into Private's, making that folder when it isn't there. */
function useMove(skill: SkillDetail): (place: SkillPlace) => Promise<void> {
  const tree = useTreeState();
  const actions = useFileActions();
  return async (place) => {
    const folder = nodeAtPath(tree, skill.path);
    const root =
      place.target.scope === "personal"
        ? [...(tree.children.get(null) ?? [])].map((id) => tree.nodes.get(id)).find((node) => node && isMyFilesRoot(node))
        : place.team
          ? tree.nodes.get(place.team.rootId)
          : undefined;
    if (!folder || !root) return void toast.error("Couldn't find where to move it");
    let skills = childrenOf(tree, root.id).find((child) => child.kind === "folder" && child.name.toLowerCase() === "skills");
    if (!skills) {
      const made = await actions.create(root.id, "Skills", "folder");
      if (!made) return;
      skills = made as unknown as TreeNode;
    }
    if (await actions.move(folder.id, skills.id)) toast.success(`Moved ${skill.title} to ${placeName(place)}`, { description: "Agents working there get it from their next start." });
  };
}

// Where it was used -----------------------------------------------------------------------------

const USES_SHOWN = 12;

function Uses({ skill }: { skill: SkillDetail }) {
  const { workspace } = useActiveWorkspace();
  const uses = useQuery({ ...skillUsesQuery(workspace.id, skill.id), retry: false });
  if (uses.isPending) return <Skeleton className="h-16" />;
  if (uses.isError) return <p className="text-sm text-muted-foreground">Can't load where it was used.</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {uses.data.uses.slice(0, USES_SHOWN).map((use, index) => (
        <li key={`${use.at}-${index}`} className="flex min-w-0 items-baseline gap-3 text-sm">
          <div className="flex min-w-0 flex-1 flex-col">
            <UseTitle use={use} />
            <span className="truncate text-[13px] leading-[18px] text-muted-foreground">{[use.person?.name, use.agent?.name].filter(Boolean).join(" · ")}</span>
          </div>
          <span className="shrink-0 text-[13px] text-muted-foreground">{lastUsed(use.at)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The chat or the task it was used in. */
function UseTitle({ use: { run } }: { use: SkillUse }) {
  if (!run) return <span className="truncate text-muted-foreground">A run you can't open</span>;
  const target = run.chatId ? at.chat({ id: run.chatId, title: run.title }) : run.taskId ? at.task({ id: run.taskId }) : null;
  const words = run.title || (run.chatId ? "A chat" : (run.taskId ?? "A run"));
  return target ? (
    <Link {...target} className="truncate rounded-sm text-link outline-none hover:underline focus-visible:underline">
      {words}
    </Link>
  ) : (
    <span className="truncate">{words}</span>
  );
}
