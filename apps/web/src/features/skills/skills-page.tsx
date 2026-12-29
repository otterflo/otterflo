import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { PageBody } from "@otterflo/ui/components/page-body";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { BookOpen01Icon, HugeiconsIcon, PlusSignIcon, Settings02Icon } from "@otterflo/ui/lib/icons";
import { usePageAbout } from "@/features/chats/beside/about";
import { AskFirst } from "@/features/empty/ask-first";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { catalogQuery } from "@/features/plugins/api";
import { FindField } from "@/features/plugins/discover/page-bits";
import { LoadingRows } from "@/features/tools/loading-rows";
import { ToolPage, type PagePlace } from "@/features/tools/tool-page";
import { useFind } from "@/features/tools/use-find";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { AddedSkills } from "./added-skills";
import { skillCatalogQuery, skillPartsQuery } from "./api";
import { catalogMatches, categoryRows, categoryTitle, notAdded, type SkillCategoryFilter, skillInCategory, skillMatches } from "./catalog";
import { ImportDialog } from "./import-dialog";
import { allSkills } from "./model";
import { type SkillsPageSearch, skillsAt } from "./routes";
import { VerifiedSkills } from "./verified-skills";

/** The page in its own top row. */
export const SKILLS: PagePlace = { icon: BookOpen01Icon, label: "Skills" };

/** How many added skills show before "See all", while the verified ones stand under them. */
const ADDED_SHOWN = 6;

const count = (skills: number) => `${skills.toLocaleString("en-US")} ${skills === 1 ? "skill" : "skills"}`;

/**
 * Skills (contracts/skills-catalog.md): the ones the person can open, and Otterflo's verified ones that
 * nobody here has added yet. All or only the added ones, by category, with one search over both. New ones
 * come in with Import a skill, from GitHub or a file.
 */
export function SkillsPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as SkillsPageSearch;
  const parts = useQuery(skillPartsQuery(workspace.id));
  const catalog = useQuery(skillCatalogQuery(workspace.id));
  const plugins = useQuery({ ...catalogQuery(workspace.id), retry: false });
  const go = (next: Partial<SkillsPageSearch>) => void navigate({ ...skillsAt.page(), search: (previous: SkillsPageSearch) => ({ ...previous, ...next }), replace: true });
  const [query, setQuery] = useFind(search.q, (text) => go({ q: text || undefined }));
  const [importing, setImporting] = useState(false);
  // A list is about no one thing.
  usePageAbout(null);

  const onlyAdded = search.tab === "added";
  const category: SkillCategoryFilter = search.category ?? "all";
  const searching = query.trim().length > 0;
  const filtered = searching || category !== "all";

  const skills = useMemo(() => allSkills(parts.data?.parts), [parts.data]);
  const ready = useMemo(() => notAdded(catalog.data?.skills ?? [], skills), [catalog.data, skills]);
  const names = useMemo(() => new Map((plugins.data?.entries ?? []).map((entry) => [entry.provider, entry.name])), [plugins.data]);
  const found = skills.filter((skill) => skillMatches(skill, query));
  const foundReady = ready.filter((entry) => catalogMatches(entry, query));
  const added = found.filter((skill) => skillInCategory(skill, category));
  const verified = onlyAdded || category === "other" ? [] : foundReady.filter((entry) => category === "all" || entry.category === category);

  const isRead = parts.isSuccess && (onlyAdded || !catalog.isPending);
  const nothing = isRead && added.length === 0 && verified.length === 0 && (onlyAdded || !catalog.isError);

  return (
    <ToolPage places={[SKILLS]} actions={<PageMenu />}>
      <PageBody width="list">
        <PageTitle
          count={isRead ? count(onlyAdded ? skills.length : skills.length + ready.length) : null}
          actions={
            <Button variant="outline" size="page" onClick={() => setImporting(true)}>
              Import a skill
            </Button>
          }
        >
          Skills
        </PageTitle>
        <p className="pt-1 text-sm text-muted-foreground">How your team does its work, written down for agents.</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-5">
          <Segmented
            label="What shows"
            value={onlyAdded ? "added" : "all"}
            onChange={(next) => go({ tab: next === "added" ? "added" : undefined })}
            items={[
              { value: "all", label: "All" },
              { value: "added", label: "Added" },
            ]}
          />
          <FindField label="Search skills" placeholder="Search skills" value={query} onChange={setQuery} />
          <CategoryChoice value={category} rows={categoryRows(found, onlyAdded ? [] : foundReady)} onChange={(next) => go({ category: next === "all" ? undefined : next })} />
        </div>

        {nothing && searching ? (
          <NothingFound
            title={category === "all" ? "No skill by that name" : `No skill by that name in ${categoryTitle(category)}`}
            clear={category === "all" ? "Clear search" : "Search all categories"}
            onClear={() => (category === "all" ? setQuery("") : go({ category: undefined }))}
          />
        ) : nothing && category !== "all" ? (
          <NothingFound title={onlyAdded ? `No added skills in ${categoryTitle(category)}` : `No skills in ${categoryTitle(category)}`} clear="Show all categories" onClear={() => go({ category: undefined })} />
        ) : onlyAdded && nothing ? (
          <NoSkills onSeeVerified={() => go({ tab: undefined })} />
        ) : (
          <>
            {parts.isPending ? (
              <LoadingRows label="Loading the skills" className="pt-14" />
            ) : parts.isError ? (
              <DidNotRead onRetry={() => void parts.refetch()}>Can’t load the skills.</DidNotRead>
            ) : added.length ? (
              <AddedSkills skills={added} most={onlyAdded || filtered ? undefined : ADDED_SHOWN} onSeeAll={() => go({ tab: "added" })} />
            ) : filtered ? null : (
              <section aria-label={`Added in ${workspace.name}`} className="pt-6">
                <SectionTitle>Added in {workspace.name}</SectionTitle>
                <p className="pt-1 text-sm text-muted-foreground">No skills yet. Add a verified one, or import your own from GitHub or a file.</p>
              </section>
            )}
            {onlyAdded || category === "other" ? null : catalog.isPending ? (
              <LoadingRows label="Loading the verified skills" className="pt-14" />
            ) : catalog.isError ? (
              <DidNotRead onRetry={() => void catalog.refetch()}>Can’t load the verified skills.</DidNotRead>
            ) : verified.length ? (
              <VerifiedSkills entries={verified} names={names} />
            ) : filtered || ready.length ? null : (
              <p role="status" className="pt-7 text-sm text-muted-foreground">
                Every verified skill is added already.
              </p>
            )}
          </>
        )}
      </PageBody>
      <ImportDialog open={importing} onOpenChange={setImporting} />
    </ToolPage>
  );
}

/** Which kind of work: one control for every width, with how many of each there are. */
function CategoryChoice({ value, rows, onChange }: { value: SkillCategoryFilter; rows: ReturnType<typeof categoryRows>; onChange: (next: SkillCategoryFilter) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<ChoiceButton aria-label={`Category: ${value === "all" ? "all of them" : categoryTitle(value)}`} />}>{value === "all" ? "All categories" : categoryTitle(value)}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuRadioGroup value={value} onValueChange={(next: SkillCategoryFilter) => onChange(next)}>
          {rows.map((row) => (
            <DropdownMenuRadioItem key={row.id} value={row.id} label={row.title} closeOnClick>
              <span className="min-w-0 flex-1 truncate">{row.id === "all" ? "All categories" : row.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{row.count.toLocaleString("en-US")}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** ···: writing one, and how agents and imports may make them. */
function PageMenu() {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<HeaderButton label="More" />} />
      <DropdownMenuContent align="end" className="w-48">
        {/* Yours to begin with. Its page moves it to a team folder once it is ready. */}
        <DropdownMenuItem onClick={() => void navigate({ ...at.newSkill(), search: { scope: "personal" } as never })}>
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.5} />
          New skill
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate(at.settings("skills"))}>
          <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} />
          Skill settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DidNotRead({ onRetry, children }: { onRetry: () => void; children: ReactNode }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 pt-8 text-sm text-muted-foreground">
      {children}
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function NothingFound({ title, clear, onClear }: { title: string; clear: string; onClear: () => void }) {
  return (
    <EmptyState
      title={title}
      action={
        <Button variant="outline" size="page" onClick={onClear}>
          {clear}
        </Button>
      }
      className="flex-none pt-24"
    />
  );
}

function NoSkills({ onSeeVerified }: { onSeeVerified: () => void }) {
  return (
    <EmptyState
      icon={<ColorIcon name={ROLE_DRAWINGS.skill} size={72} />}
      title="No skills yet"
      note="A skill tells agents how to do one kind of job, step by step."
      ask={<AskFirst words="Write a skill for how we follow up after a call" />}
      action={
        <Button variant="outline" size="page" onClick={onSeeVerified}>
          See the verified ones
        </Button>
      }
      className="flex-none pt-16"
    />
  );
}
