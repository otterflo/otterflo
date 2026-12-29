import { describe, expect, it } from "vitest";
import type { Place } from "../types";
import {
  automaticLine,
  billingHints,
  billingLine,
  formatCode,
  healthLine,
  keepAwakeLabel,
  keepAwakeNote,
  minutesText,
  normalizeCode,
  placeLine,
  runPlaceNote,
  stateTone,
  systemLine,
  takesRuns,
  typedCode,
  waitsForSignIn,
} from "../words";

const place = (where: string, kind: Place["kind"], name: string, state: Place["state"], billing: Place["billing"] = { model: "plan", compute: "own" }): Place => ({
  where,
  kind,
  name,
  billing,
  state,
  agents: ["claude-code"],
  reason: null,
});
const mac = (state: Place["state"]) => place("mac:1", "mac", "Alex's MacBook Pro", state);
const server = (state: Place["state"]) => place("server:2", "server", "alex-server", state);
const cloud = (state: Place["state"] = "ready", compute: "own" | "otterflo" = "own") => place("cloud", "cloud", "Otterflo cloud", state, { model: "keys", compute });
const ws = { workspaceName: "Acme", harness: "claude-code" };

describe("a place in words", () => {
  it("says who pays and whose computer it is", () => {
    expect(billingHints(mac("ready"), ws)).toEqual({ model: "Your Claude plan", compute: "Your computer" });
    expect(billingHints(cloud("ready", "otterflo"), ws)).toEqual({ model: "Acme's keys", compute: "Otterflo sandbox time" });
    expect(billingHints(place("runner:3", "runner", "Acme build box", "ready", { model: "keys", compute: "own" }), ws)).toEqual({ model: "Acme's keys", compute: "Acme's computer" });
    expect(billingLine(server("ready"), { workspaceName: "Acme", harness: "codex" })).toBe("Your ChatGPT plan · Your computer");
  });

  it("says in the run order what a place is and who pays, and nothing twice", () => {
    expect(placeLine(mac("ready"), ws)).toBe("Your computer · Your Claude plan");
    expect(placeLine(server("ready"), ws)).toBe("Your server · Your Claude plan");
    expect(placeLine(place("runner:3", "runner", "Acme build box", "ready", { model: "keys", compute: "own" }), ws)).toBe("Team server · Acme's keys");
    expect(placeLine(cloud("ready", "otterflo"), ws)).toBe("Acme's keys · Otterflo sandbox time");
    expect(placeLine(cloud("ready"), ws)).toBe("Acme's keys · This server's runners");
    expect(placeLine(place("machine:4", "machine", "Your cloud machine", "ready", { model: "plan", compute: "otterflo" }), ws)).toBe("Your Claude plan · Otterflo sandbox time");
  });

  it("asks for a sign-in only where one is missing", () => {
    expect(waitsForSignIn("signed_out")).toBe(true);
    expect((["ready", "asleep", "offline", "busy", "off", "unavailable"] as const).filter(waitsForSignIn)).toEqual([]);
  });

  it("tells ready from waiting from off, and a busy place still takes runs", () => {
    expect(stateTone("ready")).toBe("ok");
    expect(stateTone("asleep")).toBe("wait");
    expect(stateTone("unavailable")).toBe("off");
    expect(takesRuns("busy")).toBe(true);
    expect(takesRuns("signed_out")).toBe(false);
  });

  it("names Automatic's place now, and why", () => {
    expect(automaticLine([mac("ready"), cloud()]).text).toBe("Automatic · Alex's MacBook Pro now");
    expect(automaticLine([mac("asleep"), server("ready"), cloud()]).text).toBe("Automatic · alex-server now (Alex's MacBook Pro is asleep)");
    expect(automaticLine([mac("offline")]).text).toBe("Automatic · waits for Alex's MacBook Pro");
    expect(automaticLine([]).now).toBeNull();
  });
});

describe("a run's note about its place", () => {
  const rerouted = {
    location: { where: "server:2", name: "alex-server", kind: "server" as const, billing: { model: "plan" as const, compute: "own" as const } },
    fallback: { from: { where: "mac:1", name: "Alex's MacBook Pro" }, reason: "asleep" as const, billingChanged: false, allowedBy: null, at: "2026-11-28T12:00:00Z" },
  };

  it("says where it ran instead, and who pays, to its person", () => {
    expect(runPlaceNote(rerouted, { mine: true, ...ws })).toEqual({ title: "Alex's MacBook Pro is asleep, so this ran on alex-server.", detail: "Your Claude plan", billingChanged: false, tone: "moved" });
    const paid = { location: { where: "cloud", name: "Otterflo cloud", kind: "cloud" as const, billing: { model: "keys" as const, compute: "own" as const } }, fallback: { ...rerouted.fallback, billingChanged: true, allowedBy: "setting" as const } };
    expect(runPlaceNote(paid, { mine: true, ...ws })).toMatchObject({ title: "Alex's MacBook Pro is asleep, so this ran in Otterflo cloud.", detail: "On Acme's keys, as your run order allows.", billingChanged: true });
  });

  it("tells teammates less", () => {
    expect(runPlaceNote(rerouted, { mine: false, ...ws })?.title).toBe("Ran on alex-server");
    const moved = { ...rerouted, fallback: { ...rerouted.fallback, reason: "moved" as const } };
    expect(runPlaceNote(moved, { mine: false, ...ws })?.title).toBe("Moved from Alex's MacBook Pro to alex-server");
    expect(runPlaceNote(moved, { mine: true, ...ws, agentName: "Claude Code" })).toMatchObject({
      title: "Alex's MacBook Pro went away while Claude Code was working, so it carried on at alex-server.",
      detail: "Changes made on Alex's MacBook Pro after it went away aren't here yet.",
    });
    // Repos the old place couldn't push are named (contracts/github.md, "Moving keeps the code").
    const unpushed = { ...moved, fallback: { ...moved.fallback, notPushed: [
      { mountId: "m1", repo: "acme/app", reason: "git_push is off" },
      { mountId: "m2", repo: "acme/lib", reason: "There wasn't time" },
    ] } };
    expect(runPlaceNote(unpushed, { mine: true, ...ws, agentName: "Claude Code" })?.detail).toBe(
      "Changes in acme/app and acme/lib on Alex's MacBook Pro weren't pushed: they are still there.",
    );
  });

  it("says what a waiting run waits for, and what could take it", () => {
    const waiting = {
      waiting: { for: { where: "mac:1", name: "Alex's MacBook Pro" }, since: "2026-11-28T12:00:00Z", reason: "asleep" as const, offers: [{ where: "cloud", name: "Otterflo cloud", billing: { model: "keys" as const, compute: "own" as const }, costs: true }] },
    };
    expect(runPlaceNote(waiting, { mine: true, ...ws })).toMatchObject({ title: "Waiting for Alex's MacBook Pro, which is asleep.", detail: "Otterflo cloud could run it now on Acme's keys.", tone: "waiting" });
    expect(runPlaceNote(waiting, { mine: false, ...ws })?.title).toBe("Waiting for Alex's MacBook Pro");
    expect(runPlaceNote({}, { mine: true, ...ws })).toBeNull();
  });
});

describe("servers, Macs and codes", () => {
  it("puts a server's first problem first", () => {
    const base = { docker: "ok" as const, runtime: "runsc" as const, view: "fuse" as const, sessions: true, diskFreeMb: 20_480, memoryFreeMb: 1_500, images: { "claude-code": "ready" as const } };
    expect(healthLine(base)).toEqual({ ok: true, text: "gVisor · Workspace view" });
    expect(healthLine({ ...base, docker: "down" })).toEqual({ ok: false, text: "Docker isn't running there" });
    expect(healthLine({ ...base, images: { codex: "missing" } })).toEqual({ ok: false, text: "Codex's image is missing" });
    expect(healthLine({ ...base, diskFreeMb: 1_024 })).toEqual({ ok: false, text: "1 GB of disk left" });
    expect(healthLine(null)).toBeNull();
  });

  it("words a Mac's keep awake and what it can't do", () => {
    expect(keepAwakeLabel("running_on_power")).toBe("While a run goes and it's plugged in");
    expect(keepAwakeLabel("never")).toBe("Never");
    expect(keepAwakeNote("alex-server")).toBe("Closing the lid still puts it to sleep. Runs then go to alex-server.");
    expect(minutesText(120)).toBe("2 minutes");
  });

  it("reads a code as typed, and refuses what can't be one", () => {
    expect(normalizeCode("wdjb-mjht")).toBe("WDJBMJHT");
    expect(normalizeCode("WDJB-MJHA")).toBeNull();
    expect(formatCode("WDJBMJHT")).toBe("WDJB-MJHT");
    expect(typedCode("wdj")).toBe("WDJ");
    expect(typedCode("wdjb mj1h")).toBe("WDJB-MJH");
    expect(systemLine({ os: "linux", arch: "x86_64", version: "0.4.0" })).toBe("Linux · x86_64 · otterflo-runner 0.4.0");
  });
});
