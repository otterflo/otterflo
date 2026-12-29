import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { queryKeys } from "@/lib/api/queries";
import { ApiError } from "@/lib/http/errors";
import { onboardingKeys } from "../api";
import { fixtureLookup, fixtureState } from "../fixtures";
import { NewWorkspaceRoute, OnboardingRoute } from "../route";
import type { OnboardingState } from "../types";

const acme = { id: "w1", name: "Acme", slug: "acme", role: "owner" };
const labs = { id: "w2", name: "Acme Labs", slug: "acme-labs", role: "owner" };
const user = { id: "u1", name: "Sam Taylor", email: "sam@acme.example", image: null };
const me = (workspaces: object[], over = {}) => [queryKeys.me, { user: { ...user, ...over }, workspaces }] as const;
const setup = (onboarding: OnboardingState | null, over = {}) =>
  [
    onboardingKeys.resume,
    { person: { name: user.name, email: user.email, emailVerified: true, needsName: false }, lookup: fixtureLookup(8), onboarding, joinable: { domain: "acme.example", workspaces: [] }, ...over },
  ] as const;
const inSetup = (workspaceId: string, step: OnboardingState["step"]) => fixtureState({ workspaceId, step });

let kept: Record<string, string> = {};
beforeEach(() => {
  kept = {};
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept[key] ?? null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

const first = (...answers: Parameters<typeof pageAt>[2] & object) => pageAt("/onboarding", OnboardingRoute, answers);
const another = (...answers: Parameters<typeof pageAt>[2] & object) => pageAt("/workspaces/new", NewWorkspaceRoute, answers);
const WEBSITE = "What’s your company’s website?";
const FOLDERS = "Which teams work at";

describe("a new company's setup", () => {
  it("opens at the step the server says", async () => {
    expect((await first(me([]), setup(null))).text).toContain(WEBSITE);
    expect((await first(me([acme]), setup(inSetup("w1", "company")))).text).toContain(WEBSITE);
    expect((await first(me([acme]), setup(inSetup("w1", "teams")))).text).toContain(FOLDERS);
    expect((await first(me([acme]), setup(inSetup("w1", "people")))).text).toContain(FOLDERS);
    // Tools have no step, and what is left of setup then is to finish it.
    for (const step of ["tools", "first_result", "finished"] as const) expect((await first(me([acme]), setup(inSetup("w1", step)))).text).toContain("Opening");
  });

  it("asks for a name first when the account has none", async () => {
    const nameless = { person: { name: "", email: user.email, emailVerified: true, needsName: true } };
    expect((await first(me([], { name: "" }), setup(null, nameless))).text).toContain("What should we call you?");
    expect((await another(me([acme], { name: "" }), setup(null, nameless))).text).toContain("What should we call you?");
  });

  it("offers a workspace of the same company, whose name keeps its own direction and not the sentence's", async () => {
    const joinable = { domain: "acme.example", workspaces: [{ id: "w9", name: "شركة الميناء", slug: "harbor", members: 1 }] };
    const { html, text } = await first(me([]), setup(null, { joinable }));
    expect(text).toContain("شركة الميناء is on Otterflo already 1 member.");
    expect(html).toContain('<bdi>شركة الميناء</bdi> is on Otterflo already');
    // The company is made already: there is nothing to join instead.
    expect((await first(me([acme]), setup(inSetup("w1", "company"), { joinable }))).text).not.toContain("is on Otterflo already");
  });

  it("says so and offers another try when the server can't say", async () => {
    for (const page of [first, another]) {
      const { text } = await page(me([acme]), [onboardingKeys.resume, new ApiError("api", 500, "internal", "Something went wrong.")]);
      expect(text).toContain("Something went wrong. Try again");
      expect(text).not.toContain(WEBSITE);
    }
  });

  it("is one form on a server without these steps", async () => {
    const { text } = await first(me([]), [onboardingKeys.resume, new ApiError("api", 404, "not_found", "Not found.")]);
    expect(text).toContain("Create workspace");
    expect(text).not.toContain(WEBSITE);
  });

  it("puts that form's two buttons under each other where they don't fit beside each other", async () => {
    const { html } = await another(me([acme]), [onboardingKeys.resume, new ApiError("api", 404, "not_found", "Not found.")]);
    expect(html).toMatch(/<div class="[^"]*flex-wrap[^"]*"><button[^>]*>(?:(?!<\/button>).)*Skip for now/s);
  });

  it("has no way back for somebody's first company", async () => {
    expect((await first(me([]), setup(null))).text).not.toContain("Back to");
    expect((await first(me([acme]), setup(inSetup("w1", "teams")))).text).not.toContain("Back to");
  });
});

const typed = (draft: object) => (kept["otterflo.onboarding.draft.u1.first"] = JSON.stringify({ at: Date.now(), draft }));

describe("filling it in by hand while the website is read", () => {
  const name = { kind: "name", name: "Harbor Boats", shortName: "" };

  it("keeps the name's field, with what was typed in it, when the website's name comes", async () => {
    typed({ mine: true, own: { edits: { name }, removed: [] } });
    const { html } = await first(me([]), setup(null));
    expect(html).toMatch(/<input[^>]*aria-label="Company name"[^>]*value="Harbor Boats"/);
    // The rest is filled in.
    expect(html).toMatch(/<input[^>]*aria-label="What your company does"[^>]*value="Online booking/);
  });

  it("keeps it for somebody who is about to type, and shows the found name in it", async () => {
    typed({ mine: true });
    const { html } = await first(me([]), setup(null));
    expect(html).toMatch(/<input[^>]*aria-label="Company name"[^>]*value="Acme Software"/);
  });

  it("is text with a pencil for everybody else", async () => {
    const { html, text } = await first(me([]), setup(null));
    expect(html).not.toContain('aria-label="Company name"');
    expect(html).toContain('aria-label="Change the name and address"');
    expect(text).toContain("Acme Software");
  });
});

describe("a website that isn't read yet", () => {
  const without = () => first(me([]), setup(null, { lookup: null }));

  it("is offered to be read, over the rest to fill in", async () => {
    typed({ website: "boats.example", blank: true });
    const { text, html } = await without();
    expect(html).toContain('value="boats.example"');
    expect(html).toContain('aria-label="Company name"');
    expect(text).toContain("Look it up Look it up, or fill in the basics.");
    expect(text).not.toContain("No website to read");
  });

  it("is read by itself again when only the first try didn't get through", async () => {
    typed({ website: "acme.example" });
    const { html } = await without();
    expect(html).toContain('value="acme.example"');
    expect(html).not.toContain("Look it up");
    expect(html).not.toContain('aria-label="Company name"');
  });
});

describe("one more company", () => {
  it("starts from nothing, whatever was found or left before", async () => {
    const { text, html } = await another(me([acme]), setup(inSetup("w2", "teams")));
    expect(text).toContain(WEBSITE);
    // The field is empty: "acme.example" is only the example in it.
    expect(html).toContain('placeholder="acme.example"');
    expect(html).not.toContain('value="acme.example"');
    expect(html).not.toContain("Acme Software");
  });

  it("leads back to the workspace they came from, on both steps", async () => {
    expect((await another(me([acme]), setup(null))).text).toContain("Back to Acme");
    expect((await first(me([acme, labs]), setup(inSetup("w2", "company")))).text).toContain("Back to Acme ");
    expect((await first(me([acme, labs]), setup(inSetup("w2", "teams")))).text).toContain("Back to Acme ");
  });

  it("leads to the list when nobody knows which of them that is", async () => {
    expect((await another(me([acme, labs]), setup(null))).text).toContain("Back to your workspaces");
    kept["otterflo.workspace.last"] = JSON.stringify("w2");
    expect((await another(me([acme, labs]), setup(null))).text).toContain("Back to Acme Labs");
  });
});
