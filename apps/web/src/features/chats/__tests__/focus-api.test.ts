import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Command } from "@otterflo/ui/components/command";
import type { Team } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { chatFocusOf, focusOptions, noSuchRoute, takesChatFocus, type ChatFocus } from "../focus-api";
import { ALL_FOLDERS, focusGroups, FolderRows } from "../focus-chip";

/*
 * A chat's focus (contracts/product-api.md, "A chat's focus"): what the chat carries, how the
 * composer tells a server with chat focus from one without, and the Focus chip's list.
 */

const launch: ChatFocus = { kind: "project", id: "node-launch", name: "Spring launch", path: "/Marketing/Projects/Spring launch", teamId: "marketing" };

describe("a chat's focus", () => {
  it("is the chat's, null for none, undefined where the server doesn't know chat focus", () => {
    expect(chatFocusOf({ focus: launch })).toEqual(launch);
    expect(chatFocusOf({ focus: null })).toBeNull();
    expect(chatFocusOf({})).toBeUndefined();
    expect(chatFocusOf(undefined)).toBeUndefined();
    // Something else under the name reads as none.
    expect(chatFocusOf({ focus: { ...launch, kind: "folder" as never } })).toBeNull();
  });

  it("shows the chip for a new chat, except where the server's chats say it doesn't know them", () => {
    expect(takesChatFocus([{}, { focus: null }])).toBe(true);
    expect(takesChatFocus([{}, {}])).toBe(false);
    // Someone's first chat, or a list that isn't here yet.
    expect(takesChatFocus([])).toBe(true);
    expect(takesChatFocus(undefined)).toBe(true);
  });

  it("hides the chip where the server has no projects list", () => {
    expect(noSuchRoute(new ApiError("api", 404, "not_found", "Not found"))).toBe(true);
    expect(noSuchRoute(new ApiError("api", 500, "internal", "Oops"))).toBe(false);
  });
});

const team = (id: string, name: string, extra: Partial<Team> = {}) => ({ id, name, rootId: `root-${id}`, isGeneral: false, isMember: true, ...extra });

describe("the Focus chip's options", () => {
  const teams = [team("general", "General", { isGeneral: true, isMember: false }), team("marketing", "Marketing"), team("design", "Design"), team("sales", "Sales", { isMember: false })];
  const options = focusOptions(teams, [
    { nodeId: "n2", name: "Website refresh", path: "/Design/Projects/Website refresh", teamId: "design" },
    { nodeId: "n1", name: "Spring launch", path: "/Marketing/Projects/Spring launch", teamId: "marketing" },
    { nodeId: null, name: "Not a folder yet", path: "/Marketing/Projects/Not a folder yet", teamId: "marketing" },
    { nodeId: "n3", name: "Acme onboarding", path: "/Marketing/Projects/Acme onboarding", teamId: "marketing" },
  ]);

  it("offers the teamspaces the person is in (General too), by their root folders", () => {
    expect(options.teams.map((option) => [option.kind, option.id, option.name, option.teamId])).toEqual([
      ["team", "root-general", "General", "general"],
      ["team", "root-marketing", "Marketing", "marketing"],
      ["team", "root-design", "Design", "design"],
    ]);
  });

  it("offers projects by their folder's node id, by name, leaving out any without a folder", () => {
    expect(options.projects.map((option) => [option.kind, option.id, option.name])).toEqual([
      ["project", "n3", "Acme onboarding"],
      ["project", "n1", "Spring launch"],
      ["project", "n2", "Website refresh"],
    ]);
  });

  it("groups the teamspaces, then the projects by teamspace when there are several, in the teams' order", () => {
    expect(focusGroups(options, teams).map((group) => [group.heading, group.options.map((option) => option.name)])).toEqual([
      ["Team Folders", ["General", "Marketing", "Design"]],
      ["Marketing projects", ["Acme onboarding", "Spring launch"]],
      ["Design projects", ["Website refresh"]],
    ]);
  });

  it("finds them by name or path, with one Projects group when they share a teamspace", () => {
    expect(focusGroups(options, teams, "spring").map((group) => [group.heading, group.options.map((option) => option.id)])).toEqual([["Projects", ["n1"]]]);
    expect(focusGroups(options, teams, "marketing").map((group) => [group.heading, group.options.map((option) => option.id)])).toEqual([
      ["Team Folders", ["root-marketing"]],
      ["Projects", ["n3", "n1"]],
    ]);
    expect(focusGroups(options, teams, "nothing like it")).toEqual([]);
  });

  /** The menu's rows as they are drawn: each one's name, whether it is the chat's, and whether it waits for ↑. */
  const drawn = (current: ChatFocus | null, query = "") => {
    const rows = createElement(FolderRows, { groups: focusGroups(options, teams as Team[], query), teams: teams as Team[], current, query, loading: false, onPick: () => {} });
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Command, null, rows)));
    return [...html.matchAll(/<div[^>]*data-slot="command-item"[^>]*>/g)].map(([row]) => {
      const value = /data-value="([^"]*)"/.exec(row)![1]!;
      const name = value === "all" ? ALL_FOLDERS : [...options.teams, ...options.projects].find((option) => `${option.kind}:${option.id}` === value)!.name;
      return `${name}${/aria-current="true"/.test(row) ? ", picked" : ""}${/data-passive/.test(row) ? ", waits" : ""}`;
    });
  };

  it("starts its mark on the chat's own folder, so ↵ straight after opening changes nothing", () => {
    expect(drawn(options.projects[1]!)).toEqual(["All folders, waits", "General, waits", "Marketing, waits", "Design, waits", "Acme onboarding, waits", "Spring launch, picked", "Website refresh"]);
    expect(drawn(options.teams[0]!)).toEqual(["All folders, waits", "General, picked", "Marketing", "Design", "Acme onboarding", "Spring launch", "Website refresh"]);
    expect(drawn(null)).toEqual(["All folders, picked", "General", "Marketing", "Design", "Acme onboarding", "Spring launch", "Website refresh"]);
  });

  it("starts it on the first match once something is typed", () => {
    expect(drawn(options.projects[1]!, "design")).toEqual(["Design", "Website refresh"]);
    expect(drawn(options.projects[1]!, "all")).toEqual(["All folders"]);
  });
});
