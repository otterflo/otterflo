import { describe, expect, it } from "vitest";
import { fixtureLookup, fixtureState } from "../fixtures";
import { canReturnTo, indicatorSteps, isSkippable, nextPosition, previousStep, progressFromState, screenFor, screenStep, timeLeftLabel } from "../steps";

describe("the steps", () => {
  it("lets Teams, People and Tools be skipped, never Sign up or Company", () => {
    expect(isSkippable("signup")).toBe(false);
    expect(isSkippable("company")).toBe(false);
    expect(isSkippable("teams")).toBe(true);
    expect(isSkippable("people")).toBe(true);
    expect(isSkippable("tools")).toBe(true);
  });

  it("goes Company, Teams, People, Tools, then done", () => {
    expect(nextPosition("signup")).toBe("company");
    expect(nextPosition("company")).toBe("teams");
    expect(nextPosition("people")).toBe("tools");
    expect(nextPosition("tools")).toBe("done");
  });

  it("marks done, skipped, current and upcoming steps for the indicator", () => {
    const state = fixtureState({ step: "people", steps: { company: "done", teams: "skipped", people: "pending", tools: "pending" } });
    const marks = indicatorSteps(progressFromState(state)).map((step) => [step.id, step.mark]);
    expect(marks).toEqual([
      ["signup", "done"],
      ["company", "done"],
      ["teams", "skipped"],
      ["people", "current"],
      ["tools", "upcoming"],
    ]);
  });

  it("keeps Company current between its confirm and Looks right", () => {
    const progress = progressFromState(fixtureState({ step: "company", steps: { company: "confirmed", teams: "pending", people: "pending", tools: "pending" } }));
    expect(progress.current).toBe("company");
    expect(progress.completed).toEqual(["signup"]);
  });

  it("goes back only to steps reached already, never to Sign up", () => {
    const progress = progressFromState(fixtureState({ step: "tools", steps: { company: "done", teams: "done", people: "skipped", tools: "pending" } }));
    expect(canReturnTo(progress, "signup")).toBe(false);
    expect(canReturnTo(progress, "company")).toBe(true);
    expect(canReturnTo(progress, "teams")).toBe(true);
    expect(canReturnTo(progress, "people")).toBe(true);
    expect(canReturnTo(progress, "tools")).toBe(false);
    expect(canReturnTo({ ...progress, current: "done" }, "teams")).toBe(false);
  });

  it("points Back (⌘[) at the step before, and nowhere from Company", () => {
    const at = (step: "company" | "teams" | "people" | "tools") =>
      previousStep(progressFromState(fixtureState({ step, steps: { company: "done", teams: "done", people: "done", tools: "pending" } })));
    expect(at("tools")).toBe("people");
    expect(at("people")).toBe("teams");
    expect(at("teams")).toBe("company");
    expect(at("company")).toBeNull();
    // Company is still being confirmed: nothing to go back to from Teams' point of view.
    expect(previousStep(progressFromState(fixtureState({ step: "company" })))).toBeNull();
  });

  it("estimates ten seconds a step still to go", () => {
    expect(timeLeftLabel("company")).toBe("About 40 s left");
    expect(timeLeftLabel("tools")).toBe("About 10 s left");
    expect(timeLeftLabel("done")).toBeNull();
  });
});

describe("resuming after a reload", () => {
  const none = { plain: false };

  it("asks for the website when there is no lookup, or the address is personal", () => {
    expect(screenFor({ lookup: null, onboarding: null }, none).kind).toBe("website");
    expect(screenFor({ lookup: { ...fixtureLookup(0), status: "needs_website", personal: true }, onboarding: null }, none).kind).toBe("website");
  });

  it("shows the checklist while the lookup reads or its findings are held, then the findings", () => {
    expect(screenFor({ lookup: fixtureLookup(5), onboarding: null }, none).kind).toBe("reading");
    expect(screenFor({ lookup: fixtureLookup(8, { held: true }), onboarding: null }, none).kind).toBe("reading");
    expect(screenFor({ lookup: fixtureLookup(8), onboarding: null }, none).kind).toBe("findings");
  });

  it("falls back to the plain form when the site couldn't be read, or the person chose it", () => {
    const failed = { ...fixtureLookup(2), status: "failed" as const, error: { code: "timeout", message: "The site took too long." } };
    expect(screenFor({ lookup: failed, onboarding: null }, none).kind).toBe("plain");
    expect(screenFor({ lookup: fixtureLookup(8), onboarding: null }, { plain: true }).kind).toBe("plain");
  });

  it("lands on the server's step once the workspace exists", () => {
    const at = (step: "company" | "teams" | "people" | "tools" | "first_result" | "finished") => screenFor({ lookup: null, onboarding: fixtureState({ step }) }, { plain: true }).kind;
    expect(at("company")).toBe("company-files");
    expect(at("teams")).toBe("teams");
    expect(at("people")).toBe("people");
    expect(at("tools")).toBe("tools");
    expect(at("first_result")).toBe("finish");
    expect(at("finished")).toBe("finished");
  });

  it("marks the step each screen belongs to", () => {
    expect(screenStep({ kind: "plain", lookup: null })).toBe("company");
    expect(screenStep({ kind: "company-files", state: fixtureState() })).toBe("company");
    expect(screenStep({ kind: "people", state: fixtureState() })).toBe("people");
    expect(screenStep({ kind: "finish", state: fixtureState() })).toBe("done");
  });
});
