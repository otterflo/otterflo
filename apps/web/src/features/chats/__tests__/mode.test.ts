import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { effectiveMode, isChatMode, modeBlocked, modeInput, modeOfChat, offeredModes, takesAsk, withChatMode, type ModeContext } from "../mode";
import { ModeChip } from "../mode-chip";
import { PLAN_FIRST_ELSEWHERE } from "../plan-first";

/*
 * The composer's mode (contracts/agent-runs.md, "Plan first" and "Permission mode"): what each
 * mode adds to a message's `agent`, where a mode can't run, how a chat keeps it, and the chip.
 */

const MAC = "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11";
const SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const RUNNER = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";

const here = (where: string | null = null, askSupported = true): ModeContext => ({ where, askSupported });

describe("a message's mode", () => {
  it("adds nothing for Auto, permissionMode for Ask and planFirst for Plan first", () => {
    expect(modeInput("auto", here())).toEqual({});
    expect(modeInput("ask", here())).toEqual({ permissionMode: "ask" });
    expect(modeInput("plan_first", here())).toEqual({ planFirst: true });
    // As the chat builds the message's agent.
    expect({ id: "otterflo", ...modeInput("ask", here(RUNNER)) }).toEqual({ id: "otterflo", permissionMode: "ask" });
    expect({ id: "claude-code", where: RUNNER, ...modeInput("plan_first", here(RUNNER)) }).toEqual({ id: "claude-code", where: RUNNER, planFirst: true });
  });

  it("goes in Auto where Plan first can't run: the person's own Mac, server or cloud machine; Ask runs there", () => {
    for (const where of [MAC, SERVER, "machine"]) {
      expect(modeBlocked("plan_first", here(where))).toBe(PLAN_FIRST_ELSEWHERE);
      expect(modeInput("plan_first", here(where))).toEqual({});
      expect(effectiveMode("plan_first", here(where))).toBe("auto");
      expect(modeBlocked("ask", here(where))).toBeNull();
      expect(modeInput("ask", here(where))).toEqual({ permissionMode: "ask" });
    }
    for (const where of [RUNNER, "auto", "cloud", null]) {
      expect(modeBlocked("plan_first", here(where))).toBeNull();
      expect(modeBlocked("ask", here(where))).toBeNull();
    }
    expect(modeBlocked("auto", here(MAC))).toBeNull();
  });

  it("offers Ask only where the server takes it, and never sends it elsewhere", () => {
    expect(offeredModes(here())).toEqual(["auto", "ask", "plan_first"]);
    expect(offeredModes(here(null, false))).toEqual(["auto", "plan_first"]);
    expect(modeBlocked("ask", here(null, false))).toBeNull();
    expect(effectiveMode("ask", here(null, false))).toBe("auto");
    expect(modeInput("ask", here(null, false))).toEqual({});
    // Plan first doesn't depend on it.
    expect(modeInput("plan_first", here(null, false))).toEqual({ planFirst: true });
  });

  it("learns that the server takes Ask from its agent settings' permissionModes", () => {
    expect(takesAsk({ permissionModes: ["auto", "ask"] })).toBe(true);
    expect(takesAsk({ permissionModes: ["auto"] })).toBe(false);
    expect(takesAsk({})).toBe(false);
    expect(takesAsk(undefined)).toBe(false);
  });
});

describe("the chats a mode is kept for", () => {
  it("reads Plan first's list from before modes, and Ask's", () => {
    const lists = { planFirst: ["c1"], ask: ["c2"] };
    expect(modeOfChat(lists, "c1")).toBe("plan_first");
    expect(modeOfChat(lists, "c2")).toBe("ask");
    expect(modeOfChat(lists, "c3")).toBe("auto");
  });

  it("keeps a chat in one list at most", () => {
    const lists = { planFirst: ["c1"], ask: [] };
    expect(withChatMode(lists, "c1", "ask")).toEqual({ planFirst: [], ask: ["c1"] });
    expect(withChatMode(lists, "c1", "auto")).toEqual({ planFirst: [], ask: [] });
    expect(withChatMode(lists, "c2", "plan_first")).toEqual({ planFirst: ["c1", "c2"], ask: [] });
  });

  it("reads a mode from a menu's value", () => {
    expect(isChatMode("plan_first")).toBe(true);
    expect(isChatMode("full_access")).toBe(false);
    expect(isChatMode(null)).toBe(false);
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

describe("the mode chip", () => {
  const render = (value: "auto" | "ask" | "plan_first", blocked: (mode: string) => string | null = () => null, modes: Array<"auto" | "ask" | "plan_first"> = ["auto", "ask", "plan_first"]) =>
    renderToStaticMarkup(createElement(ModeChip, { choice: { value, onChange: () => {}, modes, blocked } }));
  const trigger = (html: string) => /<button([^>]*)>([\s\S]*?)<\/button>/.exec(html)!;

  it("names the mode, tinted while it isn't Auto, and the label keeps its weight", () => {
    const [, autoAttributes, autoLabel] = trigger(render("auto"));
    const [, planAttributes, planLabel] = trigger(render("plan_first"));
    expect(stripTags(autoLabel!)).toBe("Auto");
    expect(stripTags(planLabel!)).toBe("Plan first");
    expect(autoAttributes).toContain('aria-label="Mode: Auto"');
    expect(planAttributes).toContain('data-mode="plan_first"');
    // The tint is color and background only, never a weight.
    expect(planAttributes).toContain("data-[mode=plan_first]:bg-tint");
    expect(planAttributes).toContain("data-[mode=plan_first]:text-tint-foreground");
    expect(planAttributes).not.toMatch(/font-(medium|semibold|bold)/);
  });

  it("shows Auto where the mode picked can't run, or isn't offered", () => {
    const [, attributes, label] = trigger(render("plan_first", (mode) => (mode === "plan_first" ? PLAN_FIRST_ELSEWHERE : null)));
    expect(stripTags(label!)).toBe("Auto");
    expect(attributes).toContain('data-mode="auto"');
    const [, askAttributes, askLabel] = trigger(render("ask", () => null, ["auto", "plan_first"]));
    expect(stripTags(askLabel!)).toBe("Auto");
    expect(askAttributes).toContain('data-mode="auto"');
  });
});
