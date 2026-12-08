import { describe, expect, it } from "vitest";
import { isPlaceWhere, kindOfWhere, ownPlan, placeChoices, placeName, routinePlaces, settlePlace, showsPlaces, startWhere } from "../choices";
import type { Place, RunOrder } from "../types";

const MAC = "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11";
const SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const RUNNER = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";
const place = (where: string, kind: Place["kind"], name: string, state: Place["state"] = "ready"): Place => ({
  where,
  kind,
  name,
  billing: kind === "mac" || kind === "server" ? { model: "plan", compute: "own" } : { model: "keys", compute: "own" },
  state,
  agents: ["claude-code"],
  reason: state === "ready" ? null : `${name} can't.`,
});
const PLACES = [place(MAC, "mac", "Alex's MacBook Pro", "asleep"), place(SERVER, "server", "alex-server"), place(RUNNER, "runner", "Acme build box"), place("cloud", "cloud", "Otterflo cloud")];
const order = (...wheres: string[]): RunOrder => ({ order: wheres.map((where) => PLACES.find((one) => one.where === where)!), whenItCosts: "wait", whenAway: "move", moveAfterSeconds: 120 });

describe("the pickers' places", () => {
  it("reads every where a picker holds, and nothing else", () => {
    for (const where of ["auto", "cloud", "machine", MAC, SERVER, RUNNER]) expect(isPlaceWhere(where)).toBe(true);
    for (const where of ["docker", "mac:", "anywhere", null]) expect(isPlaceWhere(where)).toBe(false);
    expect(kindOfWhere("docker")).toBe("cloud");
    expect(kindOfWhere(SERVER)).toBe("server");
  });

  it("runs on the person's own plan on a Mac, a server and a cloud machine", () => {
    expect(ownPlan(MAC)).toBe(true);
    expect(ownPlan(SERVER)).toBe(true);
    expect(ownPlan("machine")).toBe(true);
    expect(ownPlan(RUNNER)).toBe(false);
    expect(ownPlan("auto")).toBe(false);
    expect(startWhere("cloud")).toBeUndefined();
    expect(startWhere("auto")).toBe("auto");
  });

  it("fills the order in with the agent's places, and grays Macs out for a chats-only task", () => {
    const choices = placeChoices(PLACES, order(MAC, "cloud"))!;
    expect(choices.order.map((one) => one.name)).toEqual(["Alex's MacBook Pro", "Otterflo cloud"]);
    const blocked = placeChoices(PLACES, order(MAC, "cloud"), { blockMac: "Antigravity runs on your computer only for chats you type yourself." })!;
    expect(blocked.places[0]).toMatchObject({ state: "unavailable", reason: "Antigravity runs on your computer only for chats you type yourself." });
    expect(placeChoices(undefined, order("cloud"))).toBeNull();
  });

  it("keeps what was picked while it can take the run, else Automatic once the order holds more than the cloud", () => {
    const choices = placeChoices(PLACES, order(MAC, SERVER, "cloud"))!;
    expect(settlePlace(choices, SERVER)).toBe(SERVER);
    expect(settlePlace(choices, MAC)).toBe(MAC);
    expect(settlePlace(choices, "auto")).toBe("auto");
    expect(settlePlace(choices, "runner:gone-0000-0000")).toBe("auto");
    const cloudOnly = placeChoices([place("cloud", "cloud", "Otterflo cloud")], order("cloud"))!;
    expect(showsPlaces(cloudOnly)).toBe(false);
    expect(settlePlace(cloudOnly, "auto")).toBe("cloud");
    // Nothing picked yet, with the cloud alone in the order: the cloud, not the first place listed.
    expect(settlePlace(placeChoices(PLACES, order("cloud")), null)).toBe("cloud");
    // Before the places load, a place picked earlier stays.
    expect(settlePlace(null, SERVER)).toBe(SERVER);
    expect(settlePlace(null, "docker")).toBe("cloud");
    expect(placeName(choices, "auto")).toBe("Automatic");
    expect(placeName(choices, SERVER)).toBe("alex-server");
  });

  it("offers a routine the cloud and team servers only, Automatic being where Otterflo's own starts go", () => {
    const choices = routinePlaces(placeChoices(PLACES, order(MAC, "cloud")), { where: RUNNER, then: "cloud" })!;
    expect(choices.places.map((one) => one.kind)).toEqual(["runner", "cloud"]);
    expect(choices.order.map((one) => one.name)).toEqual(["Acme build box", "Otterflo cloud"]);
  });
});
