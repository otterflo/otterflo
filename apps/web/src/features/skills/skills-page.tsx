import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  BubbleChatIcon,
  Calculator01Icon,
  ChartLineData01Icon,
  CodeIcon,
  CustomerSupportIcon,
  DashboardSquare01Icon,
  GithubIcon,
  HugeiconsIcon,
  type IconSvgElement,
  MagicWand01Icon,
  Megaphone01Icon,
  PaintBoardIcon,
  PencilEdit02Icon,
  Search01Icon,
  WorkflowSquare01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { catalogQuery } from "@/features/plugins/api";
import { CategoryNav } from "@/features/plugins/discover/category-list";
import { BrowseHeader, CardSkeletons, cardGrid, DiscoverBody, PluginsCrumbs, SearchField, sectionTitle, TabLink, TabsRow } from "@/features/plugins/discover/page-bits";
import { KindBadge } from "@/features/plugins/kind-badge";
import { skillCatalogQuery, skillPartsQuery, skillsClient, useSkillsSettle } from "./api";
import {
  byLine,
  type SkillCategoryFilter,
  catalogMatches,
  categoryRows,
  categoryWord,
  notAdded,
  placeWords,
  skillCategory,
  skillInCategory,
  skillKind,
  skillMatches,
  usesLine,
  worksWithLine,
} from "./catalog";
import { ImportDialog, type ImportWay } from "./import-dialog";
import type { SkillPlace } from "./places";
import { type SkillsPageSearch, skillsAt } from "./routes";
import { useSkillPlaces } from "./skill-bits";
import type { CatalogSkill, Skill, SkillCategory } from "./types";

/** How many added skills the All tab shows before "See all". */
const ADDED_SHOWN = 6;

/** Each category's mark and color: the icon tile on an added skill's card, and the category list's icon. */
const CATEGORY_LOOK: Record<SkillCategory, { icon: IconSvgElement; color: string }> = {
  sales: { icon: BubbleChatIcon, color: "#1559E8" },
  marketing: { icon: Megaphone01Icon, color: "#C2410C" },
  writing: { icon: PencilEdit02Icon, color: "#C2410C" },
  research: { icon: Search01Icon, color: "#4F46E5" },
  engineering: { icon: CodeIcon, color: "#6D28D9" },
  support: { icon: CustomerSupportIcon, color: "#0E7490" },
  design: { icon: PaintBoardIcon, color: "#B4235A" },
  finance: { icon: Calculator01Icon, color: "#925508" },
  operations: { icon: WorkflowSquare01Icon, color: "#475569" },
  data: { icon: ChartLineData01Icon, color: "#15803D" },
};

function categoryIcon(category: SkillCategoryFilter): IconSvgElement {
  if (category === "all") return DashboardSquare01Icon;
  if (category === "other") return MagicWand01Icon;
  return CATEGORY_LOOK[category].icon;
}

/**
 * Skills (P17; contracts/skills-catalog.md): the skills the person can open ("Added in Acme
 * Studio"), then Otterflo's verified skills not added yet, each with Add. By category, with All and
 * Added tabs and a search. Import a skill opens the import dialog (GitHub or a file).
 */
export function SkillsPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as SkillsPageSearch;
  const parts = useQuery(skillPartsQuery(workspace.id));
  const catalog = useQuery(skillCatalogQuery(workspace.id));
  const plugins = useQuery({ ...catalogQuery(workspace.id), retry: false });
  const tab = search.tab === "added" ? "added" : "all";
  const category: SkillCategoryFilter = search.category ?? "all";
  const [query, setQuery] = useState(search.q ?? "");
  const [importing, setImporting] = useState<ImportWay | null>(null);
  useEffect(() => setQuery(search.q ?? ""), [search.q]);

  const skills = useMemo(() => (parts.data?.parts ?? []).flatMap((part) => part.skills), [parts.data]);
  const ready = useMemo(() => notAdded(catalog.data?.skills ?? [], skills), [catalog.data, skills]);
  const names = useMemo(() => new Map((plugins.data?.entries ?? []).map((entry) => [entry.provider, entry.name])), [plugins.data]);
  const found = skills.filter((skill) => skillMatches(skill, query));
  const foundReady = ready.filter((entry) => catalogMatches(entry, query));
  const addedShown = found.filter((skill) => skillInCategory(skill, category));
  const readyShown = category === "other" ? [] : foundReady.filter((entry) => category === "all" || entry.category === category);
  const total = skills.length + ready.length;
  const capped = tab === "all" && category === "all" && !query.trim() && addedShown.length > ADDED_SHOWN;
  const go = (next: Partial<SkillsPageSearch>) => void navigate({ ...skillsAt.page(), search: (previous: SkillsPageSearch) => ({ ...previous, ...next }), replace: true });

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs trail={[{ label: "Skills" }]} />
      <DiscoverBody>
        <BrowseHeader
          title="Skills"
          description="How your team does its work, written down for agents. See the skills you have and add new ones."
          action={
            <Button onClick={() => setImporting("github")}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2.2} data-icon="inline-start" />
              Import a skill
            </Button>
          }
        />
        <TabsRow>
          <TabLink label="All" count={parts.isPending || catalog.isPending ? null : total} selected={tab === "all"} onSelect={() => go({ tab: undefined })} />
          <TabLink label="Added" count={parts.isPending ? null : skills.length} selected={tab === "added"} onSelect={() => go({ tab: "added" })} />
          <SearchField label="Search skills" placeholder={`Search ${total.toLocaleString("en-US")} skills`} value={query} onChange={setQuery} />
        </TabsRow>
        <div className="flex min-w-0 items-start gap-7">
          <div className="hidden @3xl:block">
            <CategoryNav
              rows={categoryRows(found, tab === "added" ? [] : foundReady)}
              selected={category}
              onSelect={(next) => go({ category: next === "all" ? undefined : next })}
              icon={(id, on) => <HugeiconsIcon icon={categoryIcon(id)} strokeWidth={1.75} aria-hidden className={cn("size-[13px] shrink-0", on ? "text-primary" : "text-muted-foreground")} />}
              action={{ label: "Import from GitHub", icon: GithubIcon, onClick: () => setImporting("github") }}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-7">
            <section aria-label={`Added in ${workspace.name}`} className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className={sectionTitle}>Added in {workspace.name}</h2>
                <span className="flex-1 text-[12px] leading-4 text-muted-foreground">{parts.isPending ? "" : `${addedShown.length.toLocaleString("en-US")} ${addedShown.length === 1 ? "skill" : "skills"}`}</span>
                {capped ? (
                  <button type="button" onClick={() => go({ tab: "added" })} className="text-xs font-medium text-primary outline-none hover:text-primary-hover focus-visible:underline">
                    See all {addedShown.length.toLocaleString("en-US")} ›
                  </button>
                ) : null}
              </div>
              {parts.isPending ? (
                <CardSkeletons count={3} />
              ) : parts.isError ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                  Can’t load the skills.
                  <Button size="sm" variant="outline" onClick={() => void parts.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : addedShown.length === 0 ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {query.trim() ? "No added skill by that name." : skills.length === 0 ? "No skills yet. Add a verified one, or import your own from GitHub or a file." : "No added skills in this category."}
                </p>
              ) : (
                <div className={cardGrid}>
                  {(capped ? addedShown.slice(0, ADDED_SHOWN) : addedShown).map((skill) => (
                    <AddedSkillCard key={skill.id} skill={skill} />
                  ))}
                </div>
              )}
            </section>
            {tab === "all" && category !== "other" ? (
              <section aria-label="Verified skills" className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h2 className={sectionTitle}>Verified skills</h2>
                  <span className="flex-1 text-[12px] leading-4 text-muted-foreground">Written and checked by Otterflo · add one and make it yours</span>
                </div>
                {catalog.isPending ? (
                  <CardSkeletons count={3} />
                ) : catalog.isError ? (
                  <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    Can’t load the verified skills.
                    <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>
                      Try again
                    </Button>
                  </div>
                ) : readyShown.length === 0 ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    {query.trim() ? "No verified skill by that name." : ready.length === 0 ? "Every verified skill is added already." : "Every verified skill in this category is added already."}
                  </p>
                ) : (
                  <div className={cardGrid}>
                    {readyShown.map((entry) => (
                      <VerifiedSkillCard key={entry.id} entry={entry} worksWith={worksWithLine(entry.worksWith, names)} />
                    ))}
                  </div>
                )}
              </section>
            ) : null}
          </div>
        </div>
      </DiscoverBody>
      <ImportDialog open={importing !== null} way={importing ?? "github"} onOpenChange={(open) => (open ? null : setImporting(null))} />
    </ShortcutScope>
  );
}

/** The 32px tile: the category's mark on its tint; the workspace's own skills have the skill's wand. */
function SkillTile({ category, plain = false }: { category: SkillCategory | null; plain?: boolean }) {
  if (plain) {
    return (
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-muted-foreground">
        <HugeiconsIcon icon={category ? CATEGORY_LOOK[category].icon : MagicWand01Icon} strokeWidth={1.6} className="size-[18px]" />
      </span>
    );
  }
  const look = category ? CATEGORY_LOOK[category] : null;
  const style: CSSProperties | undefined = look ? { color: look.color, backgroundColor: `color-mix(in srgb, ${look.color} 10%, transparent)` } : undefined;
  return (
    <span aria-hidden style={style} className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", !look && "bg-file-skill/10 text-file-skill")}>
      <HugeiconsIcon icon={look?.icon ?? MagicWand01Icon} strokeWidth={1.6} className="size-[18px]" />
    </span>
  );
}

/**
 * An added skill (P17): its tile, name, "Sales · by Sam Taylor" (or "from Otterflo"), Verified or
 * Custom, where it lives and how often it was used this week. A verified copy someone edited is
 * theirs now: Custom, "based on" the skill it came from. Opens the skill's page.
 */
export function AddedSkillCard({ skill }: { skill: Skill }) {
  const kind = skillKind(skill);
  const basedOn = kind === "custom" && skill.catalog ? skill.catalog.title : null;
  return (
    <Link
      {...at.skill(skill)}
      data-skill={skill.id}
      data-kind={kind}
      className={cn("flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-background p-3.5 outline-none hover:bg-sidebar focus-visible:bg-accent", skill.state !== "on" && "opacity-70")}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <SkillTile category={skillCategory(skill)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold text-foreground">{skill.title}</span>
          <span className="truncate text-[12px] leading-4 text-muted-foreground">
            {byLine(skill)}
            {basedOn ? ` · based on ${basedOn}` : ""}
          </span>
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4">
        <span className="max-w-[60%] shrink-0 truncate font-medium text-foreground">{placeWords(skill)}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">· {skill.state === "off" ? "off" : skill.state === "held" ? "needs a look" : usesLine(skill)}</span>
        <KindBadge kind={kind} />
      </span>
    </Link>
  );
}

/** A verified skill not added yet (P17): what it does, what it works with, Verified, and Add at the bottom right, into a place the person picks. */
export function VerifiedSkillCard({ entry, worksWith }: { entry: CatalogSkill; worksWith: string | null }) {
  const category = categoryWord(entry.category);
  return (
    <div data-catalog-skill={entry.id} className="flex min-w-0 flex-col gap-2.5 rounded-[10px] border border-border bg-background p-3.5">
      <span className="flex min-w-0 items-center gap-2.5">
        <SkillTile category={(category ? entry.category : null) as SkillCategory | null} plain />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold text-foreground">{entry.title}</span>
          <span className="truncate text-[12px] leading-4 text-muted-foreground">{[category, worksWith].filter(Boolean).join(" · ")}</span>
        </span>
      </span>
      <p className="flex-1 text-[13px] leading-[18px] text-muted-foreground">{entry.summary}</p>
      <span className="flex items-center justify-between gap-2">
        <KindBadge kind="verified" />
        <AddSkillMenu entry={entry} />
      </span>
    </div>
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
    onError: (error) => toast.error("Couldn't add it", { description: error instanceof Error ? error.message : undefined }),
    onSettled: settle,
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={add.isPending} aria-label={`Add ${entry.title}`} />}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
        {add.isPending ? "Adding…" : "Add"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Add to</DropdownMenuLabel>
          {places.map((place) => (
            <DropdownMenuItem key={place.key} onClick={() => add.mutate(place)}>
              {place.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
