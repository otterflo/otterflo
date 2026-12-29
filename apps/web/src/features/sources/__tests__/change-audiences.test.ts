import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { sourceKeys, useChangeAudiences, type Audience, type SourceRules } from "../api";
import { moveAudience } from "../rules";

const ID = "d945f448-6f53-43f4-af5b-f8a05d0c4840";
const audience = (name: string): Audience => ({ id: name.toLowerCase(), name, teamIds: [`t-${name.toLowerCase()}`], dbRole: null });
const rules = (...names: string[]): SourceRules => ({ audiences: names.map(audience), defaultAudience: { dbRole: "otterflo_default" }, tables: [] });

let onTheServer: SourceRules;
let sent: { method: string; body: { audiences: { id?: string; name: string }[] } }[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("fetch", async (_: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method === "GET") return Response.json(onTheServer);
    const body = JSON.parse(String(init.body)) as (typeof sent)[number]["body"];
    sent.push({ method, body });
    return Response.json(body.audiences);
  });
});
afterEach(() => void vi.unstubAllGlobals());

describe("changing the audiences of a database", () => {
  it("makes the change to the list as it is now, not as this page read it", async () => {
    const app = await appAt("/w/acme/plugins");
    app.queryClient.setQueryData(sourceKeys.rules(ID), rules("Support", "Finance"));
    // Meanwhile someone else added one.
    onTheServer = rules("Support", "Finance", "Sales");
    await app.says(() => useChangeAudiences(ID)).mutateAsync((audiences) => moveAudience(audiences, "finance", -1));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.method).toBe("PUT");
    expect(sent[0]!.body.audiences.map(({ name }) => name)).toEqual(["Finance", "Support", "Sales"]);
  });
});
