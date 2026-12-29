import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ConnectCard, ConnectCards } from "@otterflo/ui/components/connect-card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, ZoomInAreaIcon } from "@otterflo/ui/lib/icons";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { skillsClient, useSkillsSettle } from "./api";
import { categoryWord, isSkillCategory, worksWith, worksWithLine } from "./catalog";
import type { SkillPlace } from "./places";
import { PlaceIcon, useSkillPlaces } from "./skill-bits";
import type { CatalogSkill, SkillCategory } from "./types";

/** The kind of work a verified skill is for, as a picture. A skill people have has the book everywhere. */
const CATEGORY_DRAWINGS: Readonly<Record<SkillCategory, ColorIconName>> = {
  sales: "crm",
  marketing: "campaigns",
  writing: "sign",
  research: "globe",
  engineering: "code",
  support: "support",
  design: "designs",
  finance: "sheets",
  operations: "routines",
  data: "dashboards",
};

/** How many logos of what a skill works with stand on its card. */
const LOGOS = 3;

/**
 * Otterflo's verified skills that nobody here has added yet, each with what it does, whole, and Add. Adding
 * one copies it into the place the person picks. `names` has the apps' names by their ids.
 */
export function VerifiedSkills({ entries, names }: { entries: readonly CatalogSkill[]; names: ReadonlyMap<string, string> }) {
  return (
    <section aria-labelledby="verified-skills" className="pt-7">
      <SectionTitle id="verified-skills" note="Written and checked by Otterflo. Add one and make it yours.">
        Verified skills
      </SectionTitle>
      {/* Wide enough that what a skill does is never cut: it is all there is to read before adding it. */}
      <ConnectCards wide least={440} aria-labelledby="verified-skills" className="pt-3">
        {entries.map((entry) => (
          <VerifiedSkillCard key={entry.id} entry={entry} names={names} />
        ))}
      </ConnectCards>
    </section>
  );
}

export function VerifiedSkillCard({ entry, names }: { entry: CatalogSkill; names: ReadonlyMap<string, string> }) {
  const detailed = useView() === "detailed";
  const things = worksWith(entry.worksWith, names);
  const line = worksWithLine(things);
  return (
    <ConnectCard
      data-catalog-skill={entry.id}
      picture={<ColorIcon name={isSkillCategory(entry.category) ? CATEGORY_DRAWINGS[entry.category] : "skill"} size={28} />}
      name={entry.title}
      line={entry.summary}
      lines={2}
      state={
        line || detailed ? (
          <>
            {detailed ? <span>{categoryWord(entry.category)}</span> : null}
            {line ? (
              <span role="img" aria-label={line} title={line} className="flex items-center gap-1">
                {things.slice(0, LOGOS).map(({ id }) =>
                  id === "lookups" ? <HugeiconsIcon key={id} icon={ZoomInAreaIcon} strokeWidth={1.75} aria-hidden className="size-4" /> : <ProviderTile key={id} provider={id} size={16} />,
                )}
                {things.length > LOGOS ? <span className="pl-0.5">+{things.length - LOGOS}</span> : null}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      action={<AddSkillMenu entry={entry} />}
    />
  );
}

/** Add: copies the verified skill into the place picked (the workspace's for owners and admins, a team folder, Private). */
function AddSkillMenu({ entry }: { entry: CatalogSkill }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const places = useSkillPlaces();
  const settle = useSkillsSettle(workspace.id);
  const add = useMutation({
    mutationFn: (place: SkillPlace) => skillsClient().addFromCatalog(workspace.id, entry.id, place.target),
    onSuccess: (skill, place) =>
      toast.success(`Added ${entry.title}`, {
        description: `In ${place.label}. Agents can use it now.`,
        action: { label: "Open", onClick: () => void navigate(at.skill(skill)) },
      }),
    onError: (error) => toast.error(`Couldn't add ${entry.title}`, { description: failureText(error, "Try again.") }),
    onSettled: settle,
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" variant="outline" loading={add.isPending} aria-label={`Add ${entry.title}`} />}>Add</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Add to</DropdownMenuLabel>
          {places.map((place) => (
            <DropdownMenuItem key={place.key} onClick={() => add.mutate(place)}>
              <PlaceIcon scope={place.target.scope} team={place.team} />
              <span className="min-w-0 truncate">{place.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
