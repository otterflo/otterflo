/*
 * A stand-in for the Lookups REST routes (contracts/lookups.md, "REST for the Lookups pages"),
 * answering from the fixtures and keeping changes in memory. Development and tests only: api.ts
 * loads it while `localStorage["otterflo.lookups.fixtures"]` is "1", until the API serves them.
 */
import { ApiError } from "@/lib/http/errors";
import type { Requester } from "./api";
import { answerersFor, categoryPageFrom, mockState, overviewFrom, ALEX, HOOTSUITE, HUBSPOT, type FixtureState } from "./__tests__/fixtures";
import type { LookupPatch, LookupSettings } from "./types";

const ANSWERERS = [HOOTSUITE, HUBSPOT];

function notFound(): never {
  throw new ApiError("api", 404, "not_found", "Not found");
}

/** A requester over one fixture state; each call sees the changes before it. */
export function fakeLookupsRequester(state: FixtureState = mockState()): Requester {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const route = path.replace(/^\/v1\/workspaces\/[^/]+/, "");
    const parts = route.split("/").filter(Boolean).map(decodeURIComponent);
    const answer = (value: unknown) => structuredClone(value) as T;

    if (method === "GET" && route === "/lookups") return answer(overviewFrom(state));
    if (parts[0] === "lookups" && parts[1] === "categories" && parts[2]) {
      const page = categoryPageFrom(state, parts[2]) ?? notFound();
      if (method === "GET") return answer(page);
      if (method === "PUT") {
        const { on } = body as { on: boolean };
        if (on) state.categoriesOff.delete(parts[2]);
        else state.categoriesOff.set(parts[2], { by: ALEX, at: new Date().toISOString() });
        return answer(categoryPageFrom(state, parts[2]));
      }
    }
    if (method === "PATCH" && route === "/lookups/settings") {
      const patch = body as Partial<LookupSettings>;
      if (patch.monthlyCapCents !== undefined) state.monthlyCapCents = patch.monthlyCapCents;
      if (patch.newTeamFoldersOn !== undefined) state.newTeamFoldersOn = patch.newTeamFoldersOn;
      return answer({ monthlyCapCents: state.monthlyCapCents, newTeamFoldersOn: state.newTeamFoldersOn });
    }
    if (parts[0] === "lookups" && parts[1] && parts[2] === "answerers" && method === "GET") return answer(answerersFor(parts[1]));
    if (parts[0] === "lookups" && parts[1] && parts.length === 2 && method === "PUT") {
      const lookup = parts[1];
      const patch = body as LookupPatch;
      const page = overviewFrom(state).lookups.find((item) => item.id === lookup) ?? notFound();
      if (patch.on === true) {
        state.lookupsOff.delete(lookup);
        state.answeredBy.delete(lookup);
      } else if (patch.on === false) state.lookupsOff.add(lookup);
      if (patch.answeredBy === null) state.answeredBy.delete(lookup);
      else if (patch.answeredBy) {
        const account = ANSWERERS.find((one) => one.accountId === patch.answeredBy?.accountId);
        if (!account) throw new ApiError("api", 400, "invalid", "That account can't answer lookups here.");
        state.answeredBy.set(lookup, { ...account, setBy: ALEX });
      }
      const row = categoryPageFrom(state, page.category)?.lookups.find((one) => one.id === lookup);
      return answer(row);
    }
    if (parts[0] === "teams" && parts[1] && parts[2] === "lookups" && parts[3] === "categories" && method === "PUT") {
      const { on } = body as { on: boolean };
      if (on) state.teamsOff.delete(parts[1]);
      else state.teamsOff.add(parts[1]);
      const team = categoryPageFrom(state, parts[4] ?? "")?.teams.find((one) => one.teamId === parts[1]) ?? notFound();
      return answer(team);
    }
    return notFound();
  };
}

/** api.ts's requester while the dev flag is set: a short delay, like a network. */
export function fixtureRequester(): Requester {
  const request = fakeLookupsRequester();
  return async <T>(method: string, path: string, body?: unknown) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return request<T>(method, path, body);
  };
}
