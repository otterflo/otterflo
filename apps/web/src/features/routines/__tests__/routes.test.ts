import { createRootRoute, isRedirect, type AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { slugWithId } from "@/lib/links";
import { routinesActivity } from "../activity";

const [layout] = routinesActivity.routes(createRootRoute() as unknown as AnyRoute) as unknown as [{ children: Array<{ options: { path: string; beforeLoad?: (context: unknown) => unknown } }> }];
const route = (path: string) => layout.children.find((child) => child.options.path === path)!;

const TEAM = "4f0e2c1a-9b7d-4e35-8a61-0c2d3e4f5a6b";

function redirectOf(path: string, params: Record<string, string>, search: Record<string, unknown>): object | null {
  try {
    route(path).options.beforeLoad?.({ params, search });
  } catch (error) {
    if (isRedirect(error)) return (error as { options: object }).options;
    throw error;
  }
  return null;
}

describe("the Routines section's addresses", () => {
  it("has the list, the paused ones, a new one, a routine and its settings, the fixed words first", () => {
    const paths = layout.children.map((child) => child.options.path);
    expect(paths).toEqual(["/", "paused", "teams/$team", "new", "$routine", "$routine/edit"]);
  });

  it("sends a team folder's old address to the list that shows only its own, with the chat beside it", () => {
    expect(redirectOf("teams/$team", { workspace: "acme", team: slugWithId("Marketing", TEAM) }, { chat: "new" })).toMatchObject({
      to: "/w/$workspace/routines",
      params: { workspace: "acme" },
      search: { chat: "new", team: TEAM },
      replace: true,
    });
    // An address that names nothing shows all of them.
    expect(redirectOf("teams/$team", { workspace: "acme", team: "marketing" }, {})).toMatchObject({ search: { team: undefined } });
  });
});
