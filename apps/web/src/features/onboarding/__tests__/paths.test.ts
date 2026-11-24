import { describe, expect, it } from "vitest";
import { normalizeHex, textOn } from "../brand";
import { logoFileProblem, plainCompanyInput, plainNameProblem } from "../company";
import { addressKind, codeDigits, emailDomain, websiteDomain, websiteProblem } from "../email";
import { clock, setupRows, timerLabel } from "../first-result-rows";
import { fixtureState } from "../fixtures";
import { isPendingSignUp } from "../pending-signup";
import { companyFiles, previewModel } from "../preview";

describe("work and personal addresses (W54, W63)", () => {
  it("tells a work address from a personal one", () => {
    expect(addressKind("priya@fernway.example")).toBe("work");
    expect(addressKind("priya.shah@gmail.com")).toBe("personal");
    expect(addressKind("PRIYA@Outlook.com")).toBe("personal");
    expect(addressKind("priya")).toBe("invalid");
    expect(emailDomain(" priya@Fernway.Example ")).toBe("fernway.example");
  });

  it("reads the website a personal address points to", () => {
    expect(websiteDomain("fernway.example")).toBe("fernway.example");
    expect(websiteDomain("https://www.fernway.example/pricing?x=1")).toBe("fernway.example");
    expect(websiteDomain("http://fernway.example:443/")).toBe("fernway.example");
    expect(websiteDomain("not a site")).toBeNull();
    expect(websiteDomain("gmail.com")).toBeNull();
    expect(websiteProblem("")).toMatch(/website/);
    expect(websiteProblem("gmail.com")).toMatch(/mail provider/);
    expect(websiteProblem("fernway.example")).toBeNull();
  });

  it("keeps the code to six digits", () => {
    expect(codeDigits("48 1-29x7")).toBe("481297");
    expect(codeDigits("12345678")).toBe("123456");
  });

  it("only trusts a well-formed pending sign-up", () => {
    expect(isPendingSignUp({ email: "priya@gmail.com", lookupId: null, plain: true, sentAt: 1 })).toBe(true);
    expect(isPendingSignUp({ email: "priya@gmail.com", plain: true })).toBe(false);
    expect(isPendingSignUp(null)).toBe(false);
  });
});

describe("the plain form (no website, no model)", () => {
  it("needs a name and sends the basics without a lookup", () => {
    expect(plainNameProblem("  ")).toBe("Name your company.");
    expect(plainNameProblem("x".repeat(101))).toMatch(/100/);
    expect(plainCompanyInput({ name: " Fernway Software ", accent: "#1f7a4d", businessType: "software", logo: null })).toEqual({
      name: "Fernway Software",
      businessType: "software",
      logo: null,
      colors: ["#1F7A4D"],
    });
  });

  it("takes logos the API takes, under 1 MB", () => {
    expect(logoFileProblem({ type: "image/png", size: 2_000 })).toBeNull();
    expect(logoFileProblem({ type: "image/svg+xml", size: 2_000 })).toBeNull();
    expect(logoFileProblem({ type: "image/bmp", size: 2_000 })).toMatch(/PNG/);
    expect(logoFileProblem({ type: "image/png", size: 2 * 1024 * 1024 })).toMatch(/1 MB/);
  });

  it("checks brand colours and picks readable text on them", () => {
    expect(normalizeHex("1f7a4d")).toBe("#1F7A4D");
    expect(normalizeHex("#12")).toBeNull();
    expect(textOn("#1F7A4D")).toBe("#FFFFFF");
    expect(textOn("#FFD24D")).toBe("#0E0F12");
  });

  it("previews the plain form's workspace without voice.md, which has no site to be written from", () => {
    const model = previewModel(null, "Priya Shah", "company", { company: { name: "Fernway", accent: "#1F7A4D", logoUrl: null, plain: true } });
    expect(model.company.state).toBe("brand_only");
    expect(model.company.files.map((file) => file.name)).toEqual(["company.md", "brand/"]);
    expect(model.teams).toBeNull();
  });

  it("shows the company files waiting for a model once the workspace exists", () => {
    const state = fixtureState({ knowledge: { status: "needs_model", runId: null, chatId: null }, model: { usable: false } });
    expect(companyFiles(state)).toEqual([
      { name: "company.md", state: "written" },
      { name: "voice.md", state: "needs_model" },
      { name: "brand/", state: "written" },
    ]);
  });

  it("treats a run that never started without a model as waiting for one", () => {
    const state = fixtureState({ knowledge: { status: "not_started", runId: null, chatId: null }, model: { usable: false } });
    expect(companyFiles(state).find((file) => file.name === "voice.md")?.state).toBe("needs_model");
  });

  it("drops a step's draft from the preview once the person leaves the step", () => {
    const state = fixtureState({ step: "people", steps: { company: "done", teams: "skipped", people: "pending", tools: "pending" } });
    const draft = { teams: [{ key: "ops", name: "Operations", color: "indigo" as const, icon: "briefcase" }] };
    expect(previewModel(state, "Priya Shah", "people", draft).teams).toBeNull();
    expect(previewModel(state, "Priya Shah", "teams", draft).teams).toHaveLength(1);
  });

  it("shows voice.md being written while the knowledge run works", () => {
    expect(companyFiles(fixtureState()).find((file) => file.name === "voice.md")?.state).toBe("writing");
    expect(previewModel(fixtureState(), "Priya Shah", "company").company.note).toBe("Writing");
  });
});

describe("the first result (W61)", () => {
  it("formats the timer", () => {
    expect(clock(52)).toBe("0:52");
    expect(clock(725)).toBe("12:05");
    expect(clock(3729)).toBe("1:02:09");
    const timer = { signedUpAt: "2026-11-24T09:00:00.000Z", firstAnswerAt: null, seconds: null };
    expect(timerLabel(timer, Date.parse("2026-11-24T09:00:52.000Z"))).toBe("0:52");
    expect(timerLabel({ ...timer, seconds: 61 }, 0)).toBe("1:01");
  });

  it("says a model is needed when onboarding finished without one", () => {
    const state = fixtureState({
      step: "finished",
      steps: { company: "done", teams: "skipped", people: "skipped", tools: "skipped" },
      knowledge: { status: "needs_model", runId: null, chatId: null },
      firstResult: { status: "skipped", runId: null, chatId: null, reason: "no_model" },
      model: { usable: false },
    });
    const rows = setupRows(state);
    expect(rows.find((row) => row.key === "answer")).toMatchObject({ label: "First answer needs a model", link: { to: "/settings/models" } });
    expect(rows.find((row) => row.key === "teams")?.state).toBe("open");
  });

  it("lists what was set up, with the agent at work in orange", () => {
    const state = fixtureState({
      step: "finished",
      steps: { company: "done", teams: "done", people: "done", tools: "done" },
      knowledge: { status: "finished", runId: "run-1", chatId: "chat-1" },
      teams: { created: ["a", "b", "c", "d", "e"] },
      tools: { detected: [], sourceId: "source-1", uploads: { id: "node-uploads", path: "/General/Uploads" } },
      firstResult: { status: "running", runId: "run-2", chatId: "chat-2", reason: null },
    });
    const rows = setupRows(state);
    expect(rows.map((row) => [row.key, row.state, row.detail ?? null])).toEqual([
      ["company", "done", "3"],
      ["teams", "done", "5"],
      ["people", "done", "Invited"],
      ["data", "done", "Masked"],
      ["answer", "running", "Answering"],
    ]);
  });
});
