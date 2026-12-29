import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { PageTop } from "@/shell/page-top";
import { skillsClient, useSkillsSettle } from "./api";
import { markNewSkill } from "./new-skills";
import { SKILL_TEMPLATE } from "./model";
import { defaultPlace } from "./places";
import type { NewSkillSearch } from "./search";
import { useSkillPlaces } from "./skill-bits";
import { SkillSkeleton, skillTabTarget } from "./skill-page";
import { untitledTitle } from "./start-from";
import type { Skill } from "./types";

/*
 * New skill works as New page does: it makes "Untitled skill" at once, where the person started (a team
 * folder's Skills, How we work, Private; else their first team folder), with a light template, and opens
 * it with its title selected once the tree has its folder. The rest is the skill page's.
 */

const ATTEMPTS = 8;

export function NewSkillPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as NewSkillSearch;
  const teams = useQuery(teamsQuery(workspace.id));
  const places = useSkillPlaces();
  const settle = useSkillsSettle(workspace.id);
  const started = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const tree = useTreeState();
  // The skill just made, waiting for the tree to show its folder.
  const [made, setMade] = useState<Skill | null>(null);

  useEffect(() => {
    if (!made) return;
    const tab = skillTabTarget(tree, made.id);
    if (tab) {
      void navigate({ ...tab, replace: true });
      return;
    }
    // Its folder is on its way through the change feed; if it doesn't come, the skill's own page.
    const late = setTimeout(() => void navigate({ ...at.skill(made), search: { new: 1 }, replace: true }), 6000);
    return () => clearTimeout(late);
  }, [made, tree, navigate]);

  useEffect(() => {
    // Once, when it knows where it can go (StrictMode runs effects twice: the ref keeps it to one skill).
    if (started.current || !teams.data) return;
    const place = defaultPlace(places, search);
    if (!place) return setFailed("There's nowhere you can make a skill here.");
    started.current = true;
    void (async () => {
      let made: Skill | null = null;
      for (let n = 1; n <= ATTEMPTS && !made; n++) {
        try {
          made = await skillsClient().create(workspace.id, { ...place.target, title: untitledTitle(n), description: "", instructions: SKILL_TEMPLATE });
        } catch (error) {
          if (isApiError(error, "conflict")) continue;
          setFailed(error instanceof Error ? error.message : "Something went wrong.");
          return;
        }
      }
      if (!made) return setFailed("There are many untitled skills there already. Name one of them first.");
      settle();
      markNewSkill(made.id);
      // The workspace's own skills have no folder: their own page. Others open as a tab (above).
      if (made.scope === "workspace") void navigate({ ...at.skill(made), search: { new: 1 }, replace: true });
      else setMade(made);
    })();
  }, [teams.data, places, search, workspace.id, navigate, settle, attempt]);

  if (failed) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <PageTop>{null}</PageTop>
        <EmptyState
          icon={<ColorIcon name="skill" size={72} />}
          as="h1"
          title="The skill couldn't be made"
          note={failed}
          action={
            <Button
              variant="outline"
              onClick={() => {
                started.current = false;
                setFailed(null);
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          }
        />
      </div>
    );
  }
  return <SkillSkeleton />;
}
