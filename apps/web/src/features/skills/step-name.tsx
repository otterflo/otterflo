import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { skillPartsQuery } from "./api";
import { allSkills, skillForStep } from "./model";

/*
 * A "Used the … skill" step (contracts/skills.md, '"Used skill" steps'): its name shows the
 * skill's title and links its page, for a skill the reader can open. The step names the skill as
 * the agent called it (`launch-email`, `workspace/launch-email`); anything else keeps the name it
 * has.
 */

/** The skill a step's input names: Claude Code's `skill`, OpenCode's `id`, `use_skill`'s `skill`. */
export function stepSkillName(input: Record<string, unknown> | undefined): string | null {
  for (const key of ["skill", "id", "name"]) {
    const value = input?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function SkillStepName({ input, live, fallback }: { input: Record<string, unknown> | undefined; live: boolean; fallback: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const named = stepSkillName(input);
  const parts = useQuery({ ...skillPartsQuery(workspace.id), enabled: Boolean(named), retry: false });
  const skill = skillForStep(allSkills(parts.data?.parts), named);
  if (!skill) return <>{fallback}</>;
  return (
    <span>
      {live ? "Using the " : "Used the "}
      <Link {...at.skill(skill)} className="font-medium text-link hover:underline">
        {skill.title}
      </Link>
      {" skill"}
    </span>
  );
}
