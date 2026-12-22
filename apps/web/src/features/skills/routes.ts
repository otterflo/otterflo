/*
 * The Skills page's address (P17; contracts/skills-catalog.md): `/w/{ws}/plugins/skills`, with
 * `?tab=added`, `?category=` and `?q=`. The Plugins activity mounts it with `...skillsRoutes(parent)`;
 * the static `skills` segment wins over `/plugins/$source`.
 */
import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { type Target, WORKSPACE } from "@/lib/links";
import { isSkillCategory, type SkillCategoryFilter } from "./catalog";

export interface SkillsPageSearch {
  tab?: "added";
  category?: Exclude<SkillCategoryFilter, "all">;
  q?: string;
}

export function validateSkillsSearch(search: Record<string, unknown>): SkillsPageSearch {
  return {
    ...(search.tab === "added" ? { tab: "added" as const } : {}),
    ...(isSkillCategory(search.category) || search.category === "other" ? { category: search.category } : {}),
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.slice(0, 100) } : {}),
  };
}

export const skillsAt = {
  /** The Skills page (P17). */
  page: (): Target => ({ to: `${WORKSPACE}/plugins/skills` }),
};

export function skillsRoutes(parent: AnyRoute) {
  return [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/skills",
      validateSearch: validateSkillsSearch,
      component: lazyRouteComponent(() => import("./skills-page"), "SkillsPage"),
    }),
  ] as const;
}
