import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PLAN_FIRST_ELSEWHERE, planFirstBlocked, planFirstInput, withPlanFirst } from "../plan-first";
import { PlanFirstToggle } from "../plan-first-toggle";

/*
 * "Plan first" in the chat composer (contracts/agent-runs.md, "Plan first"): what a message's
 * `agent` carries, where plan first can't run, the chats it is on for, and the toggle itself.
 */

const MAC = "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11";
const SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const RUNNER = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";

describe("a message's planFirst", () => {
  it("is sent only while the toggle is on", () => {
    expect(planFirstInput({ on: true })).toEqual({ planFirst: true });
    expect(planFirstInput({ on: false })).toEqual({});
    expect(planFirstInput(null)).toEqual({});
    // As the chat builds the message's agent.
    expect({ id: "claude-code", where: RUNNER, ...planFirstInput({ on: true, blocked: planFirstBlocked(RUNNER) }) }).toEqual({ id: "claude-code", where: RUNNER, planFirst: true });
    expect({ id: "claude-code", ...planFirstInput({ on: false, blocked: null }) }).toEqual({ id: "claude-code" });
  });

  it("is left out where plan first can't run: the person's own Mac, server or cloud machine", () => {
    for (const where of [MAC, SERVER, "machine"]) {
      expect(planFirstBlocked(where)).toBe(PLAN_FIRST_ELSEWHERE);
      expect(planFirstInput({ on: true, blocked: planFirstBlocked(where) })).toEqual({});
    }
    for (const where of [RUNNER, "auto", "cloud", null, undefined]) expect(planFirstBlocked(where)).toBeNull();
  });
});

/** The markup's text: tags stripped until none is left (one pass could leave a tag behind). */
function stripTags(markup: string): string {
  let text = markup;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text.replace(/[<>]/g, "");
}

describe("the chats it is on for", () => {
  it("adds a chat once, takes it out, and keeps the newest 200", () => {
    expect(withPlanFirst(["c1"], "c2", true)).toEqual(["c1", "c2"]);
    expect(withPlanFirst(["c1", "c2"], "c2", true)).toEqual(["c1", "c2"]);
    expect(withPlanFirst(["c1", "c2"], "c1", false)).toEqual(["c2"]);
    const many = Array.from({ length: 200 }, (_, index) => `c${index}`);
    expect(withPlanFirst(many, "new", true)).toHaveLength(200);
    expect(withPlanFirst(many, "new", true).at(-1)).toBe("new");
  });
});

describe("the toggle", () => {
  const render = (choice: Parameters<typeof PlanFirstToggle>[0]["choice"]) => renderToStaticMarkup(createElement(PlanFirstToggle, { choice }));
  const button = (html: string) => /<button([^>]*)>([\s\S]*?)<\/button>/.exec(html)!;

  it("is pressed and tinted while on, and the label keeps its weight", () => {
    const on = button(render({ on: true, onChange: () => {} }));
    const off = button(render({ on: false, onChange: () => {} }));
    expect(on[1]).toContain('aria-pressed="true"');
    expect(off[1]).toContain('aria-pressed="false"');
    expect(stripTags(on[2]!)).toBe("Plan first");
    // On only tints it (color and background); the weight is the same either way.
    expect(on[1]).toContain("aria-pressed:bg-tint");
    expect(on[1]).toContain("aria-pressed:text-tint-foreground");
    expect(on[1]).not.toMatch(/aria-pressed:font-/);
  });

  it("shows off where plan first can't run, and says why", () => {
    const html = render({ on: true, onChange: () => {}, blocked: PLAN_FIRST_ELSEWHERE });
    const [, attributes] = button(html);
    expect(attributes).toContain('aria-pressed="false"');
    expect(attributes).toMatch(/aria-disabled="true"|\sdisabled=""/);
    expect(html.replace(/&#x27;/g, "'")).toContain(PLAN_FIRST_ELSEWHERE);
  });
});
