import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { skillsClient, useSkillsSettle } from "./api";
import { SKILL_TEMPLATE } from "./model";
import { defaultPlace } from "./places";
import type { NewSkillSearch } from "./search";
import { useSkillPlaces } from "./skill-bits";
import { SkillSkeleton } from "./skill-page";
import { untitledTitle } from "./start-from";
import type { Skill } from "./types";

/*
 * New skill (contracts/skills.md, "By hand"; the founder, 2026-12-08: "works like New doc"): it
 * makes "Untitled skill" at once, where the person started (a teamspace's Skills, How we work,
 * Private; else their first teamspace), with a light template, and opens its page with the title
 * selected. Everything after that is the skill page's: typing saves, as in a doc.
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
      void navigate({ ...at.skill(made), search: { new: 1 }, replace: true });
    })();
  }, [teams.data, places, search, workspace.id, navigate, settle, attempt]);

  if (failed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <span>Couldn't make the skill. {failed}</span>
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
      </div>
    );
  }
  return <SkillSkeleton />;
}
