import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PersonPresence } from "@/lib/live/presence";
import type { Person } from "@/lib/live/protocol";
import { pageInk } from "@/lib/page-ink";
import { designMarks } from "../design-presence";
import { stackFaces, TinyFace, type FaceSubject } from "../faces";
import { agentLabel, canOpen, placeOf, whereLabel } from "../presence-model";

const PRICING = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";

const person = (name: string, isMe = false): FaceSubject => ({ kind: "person", key: name, name, color: "#2563EB", isMe });
const agent = (name: string): FaceSubject => ({ kind: "agent", key: name, name, agentId: "claude-code" });

const session = (patch: Partial<Person>): Person => ({
  session: "s_1",
  userId: "u_sam",
  name: "Sam Taylor",
  app: "web",
  device: null,
  state: "active",
  color: 0,
  view: { activity: "files" },
  since: "2026-12-06T21:30:00Z",
  ...patch,
});

const presence = (sessions: Person[], state: PersonPresence["state"] = "active"): Pick<PersonPresence, "sessions" | "state"> => ({ sessions, state });

describe("face stacks", () => {
  it("puts agents first, people next and you last", () => {
    const { shown, rest } = stackFaces([person("Alex", true), person("Sam"), agent("Claude Code"), person("Dana")]);
    expect(shown.map((each) => each.name)).toEqual(["Claude Code", "Sam", "Dana", "Alex"]);
    expect(rest).toEqual([]);
  });

  it("shows three and +N past four, you first into +N", () => {
    const { shown, rest } = stackFaces([person("Alex", true), person("Sam"), agent("Claude Code"), person("Dana"), person("Jordan")]);
    expect(shown.map((each) => each.name)).toEqual(["Claude Code", "Sam", "Dana"]);
    expect(rest.map((each) => each.name)).toEqual(["Alex", "Jordan"]);
  });
});

describe("small faces", () => {
  it("have the person's own color under a letter, and one that is seen in dark without it", () => {
    const face = (size: 14 | 16) => renderToStaticMarkup(createElement(TinyFace, { subject: person("Sam"), size }));
    expect(face(16)).toContain("background-color:#2563EB");
    expect(face(16)).toContain(">S<");
    expect(face(14)).toContain(`background-color:${pageInk("#2563EB")}`);
    expect(face(14)).not.toContain(">S<");
  });
});

describe("where people are", () => {
  const titleOf = (node: string) => (node === PRICING ? "Pricing" : null);

  it("names the file only when the server sent it, else the activity", () => {
    expect(whereLabel(presence([session({ view: { activity: "files", node: PRICING, title: "Pricing.md" } })]), titleOf)).toBe("Viewing Pricing");
    expect(whereLabel(presence([session({ view: { activity: "files" } })]), titleOf)).toBe("On Home");
    expect(whereLabel(presence([session({ view: { activity: "chats" } })]), titleOf)).toBe("In Chats");
    expect(whereLabel(presence([session({ view: { activity: "tasks" } })], "away"), titleOf)).toBe("In Tasks · away");
    expect(whereLabel(presence([session({})], "reconnecting"), titleOf)).toBe("Reconnecting…");
  });

  it("follows to a file the follower has, or an activity's page, and not into files it can't see", () => {
    const has = (node: string) => node === PRICING;
    expect(canOpen({ activity: "files", node: PRICING }, has)).toBe(true);
    expect(canOpen({ activity: "files", node: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" }, has)).toBe(false);
    // The server left the node out: somewhere the follower can't see.
    expect(canOpen({ activity: "files", node: null }, has)).toBe(false);
    expect(canOpen({ activity: "chats", node: null }, has)).toBe(true);
    expect(canOpen({ activity: "settings", node: null }, has)).toBe(false);
  });

  it("follows the person's liveliest tab", () => {
    const place = placeOf(
      presence([
        session({ session: "s_1", state: "away", view: { activity: "chats" } }),
        session({ session: "s_2", state: "active", view: { activity: "files", node: PRICING } }),
      ]),
    );
    expect(place).toEqual({ activity: "files", node: PRICING });
  });

  it("says what an agent is doing, with the sea only while it works", () => {
    expect(agentLabel({ userName: "Jordan Carter" }, true)).toBe("Writing for Jordan");
    expect(agentLabel({ userName: "Jordan Carter" }, false, "Pricing")).toBe("Changed Pricing for Jordan");
  });
});

describe("design presence", () => {
  it("reads others' pointers, artboards and selections, and leaves this tab and unknown people out", () => {
    const states = new Map<number, Record<string, unknown> | null>([
      [1, { user: { userId: "u_alex", name: "Alex Morgan", color: "#86198F" }, design: { pointer: { x: 1, y: 2 }, selection: [], artboard: null } }],
      [2, { user: { userId: "u_sam", name: "Sam Taylor", color: "#2563EB" }, design: { pointer: { x: 120, y: 480 }, selection: ["l1", 4], artboard: "a1" } }],
      [3, { design: { pointer: { x: 0, y: 0 } } }],
      [4, null],
    ]);
    expect(designMarks(states, 1)).toEqual([
      { key: "2", userId: "u_sam", name: "Sam Taylor", color: "#2563EB", pointer: { x: 120, y: 480 }, artboard: "a1", oids: ["l1"] },
    ]);
  });
});
