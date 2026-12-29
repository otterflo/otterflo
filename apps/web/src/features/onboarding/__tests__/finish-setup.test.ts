import { describe, expect, it } from "vitest";
import type { CreateInvitationInput, Team } from "@/lib/api/types";
import { ApiError, networkError } from "@/lib/http/errors";
import { finishSetup, NOTHING_DONE, type PlannedPerson, type SetupCalls, type SetupPlan, type SetupResult } from "../finish-setup";
import { fixtureState } from "../fixtures";
import type { StepName, StepStatus } from "../types";

/** What the API does with these calls, as far as setup goes by it, and every way it can fail. */
class Company {
  steps: Record<StepName, StepStatus> = { company: "done", teams: "pending", people: "pending", tools: "pending" };
  finishedAt: "not yet" | "in this tab" | "in another tab" = "not yet";
  teams: Team[] = [team("General")];
  pending: string[] = [];
  members: string[] = [];
  domainJoin = false;
  /** Every email that went out, one per invitation made. */
  emails: CreateInvitationInput[] = [];
  /** The calls in the order they came. */
  log: string[] = [];
  /** Breaks a call: before it does anything, or after, when only its answer is lost. */
  breaks: Partial<Record<keyof SetupCalls, { error: Error; when: "before" | "after"; times: number }>> = {};
  atOnce = { now: 0, most: 0 };

  calls: SetupCalls = {
    state: () => this.answer("state", () => fixtureState({ step: this.finishedAt === "not yet" ? "teams" : "finished", steps: { ...this.steps } })),
    createTeams: (input) =>
      this.answer("createTeams", () => {
        this.refuseWhenFinished();
        const teams = input.teams.map(({ name }) => {
          const there = this.teams.find((item) => item.name.toLowerCase() === name.toLowerCase());
          if (there) return there;
          const made = team(name);
          this.teams.push(made);
          return made;
        });
        this.steps.teams = "done";
        return { teams, onboarding: fixtureState({ steps: { ...this.steps } }) };
      }),
    teams: () => this.answer("teams", () => this.teams),
    addTeam: ({ name }) =>
      this.answer("addTeam", () => {
        if (this.teams.some((item) => item.name.toLowerCase() === name.toLowerCase())) throw refusal(409, "conflict", "A team has that name already.");
        const made = team(name);
        this.teams.push(made);
        return made;
      }),
    setStep: (step, status) =>
      this.answer("setStep", () => {
        this.refuseWhenFinished();
        this.steps[step] = status;
      }),
    invitations: () => this.answer("invitations", () => this.pending.map((email) => ({ email }))),
    invite: (input) =>
      this.answer("invite", () => {
        if (this.members.includes(input.email)) throw refusal(409, "conflict", "User is already a member of this organization");
        if (input.email.startsWith("refused")) throw refusal(400, "invalid", "That address can't get mail.");
        this.emails.push(input);
        this.pending.push(input.email);
      }),
    setDomainJoin: (enabled) => this.answer("setDomainJoin", () => void (this.domainJoin = enabled)),
    finish: () =>
      this.answer("finish", () => {
        this.refuseWhenFinished();
        this.finishedAt = "in this tab";
      }),
  };

  private async answer<T>(name: keyof SetupCalls, does: () => T): Promise<T> {
    this.log.push(name);
    this.atOnce.now += 1;
    this.atOnce.most = Math.max(this.atOnce.most, this.atOnce.now);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.atOnce.now -= 1;
    const broken = this.breaks[name];
    const breaks = broken && broken.times > 0 ? broken : null;
    if (breaks) breaks.times -= 1;
    if (breaks?.when === "before") throw breaks.error;
    const result = does();
    if (breaks) throw breaks.error;
    return result;
  }

  private refuseWhenFinished() {
    if (this.finishedAt !== "not yet") throw refusal(409, "conflict", "Onboarding has finished for this workspace.");
  }
}

function team(name: string): Team {
  return { id: `id-${name.toLowerCase()}`, name, key: "T", color: "indigo", icon: "people", rootId: "root", isGeneral: name === "General", memberCount: 1, isMember: true };
}

const refusal = (status: number, code: string, message: string) => new ApiError("api", status, code, message);
const offline = () => networkError("api", new Error("no connection"));

const person = (email: string, folder: string | null = null, role: PlannedPerson["role"] = "member"): PlannedPerson => ({ email, folder, role });

const plan = (over: Partial<SetupPlan> = {}): SetupPlan => ({
  folders: [
    { key: "marketing", name: "Marketing", color: "indigo", icon: "megaphone", starters: ["brand.md"] },
    { key: "added-7", name: "Finance", color: "violet", icon: "money", starters: [] },
  ],
  people: [person("sam@acme.example", "marketing"), person("dana@partner.example", null, "admin")],
  domainJoin: { now: false, wanted: true },
  ...over,
});

const people = (result: SetupResult) => Object.fromEntries(Object.entries(result.progress.people).map(([email, outcome]) => [email, outcome.out || outcome.reason]));
const once = (list: readonly string[]) => new Set(list).size === list.length;

describe("finishing a company's setup", () => {
  it("makes the folders, invites everyone into theirs, lets the domain in and finishes", async () => {
    const company = new Company();
    const result = await finishSetup(plan(), company.calls);
    expect(result.done).toBe(true);
    expect(company.teams.map((item) => item.name)).toEqual(["General", "Marketing", "Finance"]);
    expect(company.emails).toEqual([
      { email: "sam@acme.example", role: "member", teamIds: ["id-marketing"] },
      { email: "dana@partner.example", role: "admin" },
    ]);
    expect(company.domainJoin).toBe(true);
    expect(company.steps).toMatchObject({ teams: "done", people: "done" });
    expect(company.finishedAt).toBe("in this tab");
  });

  it("skips what nobody picked: General alone, and no one to invite", async () => {
    const company = new Company();
    const result = await finishSetup(plan({ folders: [], people: [], domainJoin: null }), company.calls);
    expect(result.done).toBe(true);
    expect(company.steps).toMatchObject({ teams: "skipped", people: "skipped" });
    expect(company.log).toEqual(["state", "setStep", "setStep", "finish"]);
  });

  it("asks for nothing that is as wanted already", async () => {
    const company = new Company();
    company.steps.teams = "done";
    company.teams.push(team("Marketing"));
    const result = await finishSetup(
      plan({ folders: [{ key: "marketing", name: "Marketing", color: "indigo", teamId: "id-marketing" }], people: [person("sam@acme.example", "marketing")], domainJoin: { now: true, wanted: true } }),
      company.calls,
    );
    expect(result.done).toBe(true);
    expect(company.log).toEqual(["state", "invitations", "invite", "setStep", "finish"]);
    expect(company.emails[0]!.teamIds).toEqual(["id-marketing"]);
    // People of the company may still come in by themselves, so the step isn't "skipped".
    expect(company.steps.people).toBe("done");
  });

  describe("when a call fails", () => {
    const stops: Array<[keyof SetupCalls, Extract<SetupResult, { done: false }>["at"]]> = [
      ["state", "folders"],
      ["createTeams", "folders"],
      ["invitations", "people"],
      ["setDomainJoin", "domain"],
      ["setStep", "finish"],
      ["finish", "finish"],
    ];
    for (const [call, at] of stops) {
      for (const when of ["before", "after"] as const) {
        it(`${call}, ${when === "before" ? "not done" : "done, with its answer lost"}: stops there, and the next try does the rest once`, async () => {
          const company = new Company();
          const error = offline();
          company.breaks[call] = { error, when, times: 1 };
          const first = await finishSetup(plan(), company.calls);
          expect(first).toMatchObject({ done: false, at, error });

          const second = await finishSetup(plan(), company.calls, { before: first.progress });
          expect(second.done).toBe(true);
          expect(company.teams.map((item) => item.name)).toEqual(["General", "Marketing", "Finance"]);
          expect(company.emails.map((email) => email.email)).toEqual(["sam@acme.example", "dana@partner.example"]);
          expect(company.emails[0]!.teamIds).toEqual(["id-marketing"]);
          expect(company.domainJoin).toBe(true);
          expect(company.finishedAt).toBe("in this tab");
        });
      }
    }

    it("makes no folder twice and moves nothing on when the folders can't be made", async () => {
      const company = new Company();
      company.breaks.createTeams = { error: refusal(503, "storage_unavailable", "File storage isn't answering."), when: "before", times: 1 };
      const result = await finishSetup(plan(), company.calls);
      expect(result).toMatchObject({ done: false, at: "folders" });
      expect(company.log).toEqual(["state", "createTeams"]);
      expect(result.progress).toEqual(NOTHING_DONE);
    });
  });

  describe("invitations", () => {
    const five = ["avery", "casey", "drew", "jordan", "quinn"].map((name) => person(`${name}@acme.example`));

    it("keeps the ones that went out when the connection goes after three of five", async () => {
      const company = new Company();
      let sent = 0;
      const calls: SetupCalls = {
        ...company.calls,
        invite: async (input) => {
          if (sent >= 3) throw offline();
          sent += 1;
          return company.calls.invite(input);
        },
      };
      const first = await finishSetup(plan({ people: five }), calls);
      expect(first).toMatchObject({ done: false, at: "people", error: null });
      expect(Object.values(people(first)).filter((outcome) => outcome === true)).toHaveLength(3);
      expect(people(first)["quinn@acme.example"]).toBe("Can't reach Otterflo. Check your connection.");

      const second = await finishSetup(plan({ people: five }), company.calls, { before: first.progress });
      expect(second.done).toBe(true);
      expect(company.emails).toHaveLength(5);
      expect(once(company.emails.map((email) => email.email))).toBe(true);
    });

    it("doesn't send a second email when only the answer was lost", async () => {
      const company = new Company();
      company.breaks.invite = { error: offline(), when: "after", times: 1 };
      const first = await finishSetup(plan(), company.calls);
      expect(people(first)["sam@acme.example"]).not.toBe(true);
      expect(company.emails.map((email) => email.email)).toContain("sam@acme.example");

      const second = await finishSetup(plan(), company.calls, { before: first.progress });
      expect(second.done).toBe(true);
      expect(once(company.emails.map((email) => email.email))).toBe(true);
    });

    it("leaves alone whoever was invited before, from here or from another tab", async () => {
      const company = new Company();
      company.pending = ["Sam@acme.example"];
      const result = await finishSetup(plan(), company.calls);
      expect(result.done).toBe(true);
      expect(company.emails.map((email) => email.email)).toEqual(["dana@partner.example"]);
      expect(people(result)["sam@acme.example"]).toBe(true);
    });

    it("counts someone who is a member already as done", async () => {
      const company = new Company();
      company.members = ["sam@acme.example"];
      const result = await finishSetup(plan(), company.calls);
      expect(result.done).toBe(true);
      expect(people(result)["sam@acme.example"]).toBe(true);
    });

    it("sends the others when one address is refused, and stays there with the reason", async () => {
      const company = new Company();
      const wanted = plan({ people: [person("refused@acme.example"), ...five] });
      const first = await finishSetup(wanted, company.calls);
      expect(first).toMatchObject({ done: false, at: "people", error: null });
      expect(company.emails).toHaveLength(5);
      expect(people(first)["refused@acme.example"]).toBe("That address can't get mail.");
      expect(company.finishedAt).toBe("not yet");
      // The folders are made either way, so the page can lock them.
      expect(first.progress.folders).toEqual({ marketing: "id-marketing", "added-7": "id-finance" });
    });

    it("goes on without the refused ones when asked to, and still invites whoever was typed since", async () => {
      const company = new Company();
      const first = await finishSetup(plan({ people: [person("refused@acme.example")] }), company.calls);
      const second = await finishSetup(plan({ people: [person("refused@acme.example"), person("late@acme.example")] }), company.calls, {
        before: first.progress,
        withoutRefused: true,
      });
      expect(second.done).toBe(true);
      expect(company.emails.map((email) => email.email)).toEqual(["late@acme.example"]);
    });

    it("asks no more once the day's emails are used up", async () => {
      const company = new Company();
      company.breaks.invite = { error: refusal(429, "rate_limited", "This workspace has sent its invitations for today."), when: "before", times: 99 };
      const many = Array.from({ length: 20 }, (_, index) => person(`person-${index}@acme.example`));
      const result = await finishSetup(plan({ people: many }), company.calls);
      expect(new Set(Object.values(people(result)))).toEqual(new Set(["This workspace has sent its invitations for today."]));
      expect(Object.keys(people(result))).toHaveLength(20);
      expect(company.log.filter((call) => call === "invite").length).toBeLessThanOrEqual(4);
    });

    it("sends a few side by side, never all at once", async () => {
      const company = new Company();
      const many = Array.from({ length: 12 }, (_, index) => person(`person-${index}@acme.example`));
      await finishSetup(plan({ people: many }), company.calls);
      expect(company.atOnce.most).toBe(4);
      expect(company.emails).toHaveLength(12);
    });

    it("says what has gone through as it happens", async () => {
      const company = new Company();
      const seen: number[] = [];
      await finishSetup(plan(), company.calls, { onProgress: (progress) => seen.push(Object.keys(progress.people).length) });
      expect(seen).toEqual([0, 1, 2]);
    });
  });

  describe("with a second tab", () => {
    it("opens what the other tab finished, and invites the people picked here into its folders", async () => {
      const company = new Company();
      company.finishedAt = "in another tab";
      company.teams.push(team("Marketing"));
      const result = await finishSetup(plan(), company.calls);
      expect(result.done).toBe(true);
      // Finance was only suggested, and the tab that finished did without it.
      expect(company.teams.map((item) => item.name)).toEqual(["General", "Marketing"]);
      expect(company.emails[0]).toEqual({ email: "sam@acme.example", role: "member", teamIds: ["id-marketing"] });
      // Who may join was decided in the tab that finished.
      expect(company.log).not.toContain("setDomainJoin");
      expect(company.log).not.toContain("finish");
    });

    it("still makes a folder somebody typed here, once, and puts its people into it", async () => {
      const company = new Company();
      company.finishedAt = "in another tab";
      company.teams.push(team("Marketing"));
      const typed = plan({ folders: plan().folders.map((folder) => ({ ...folder, own: true })), people: [person("sam@acme.example", "added-7")] });
      const result = await finishSetup(typed, company.calls);
      expect(result.done).toBe(true);
      expect(company.teams.map((item) => item.name)).toEqual(["General", "Marketing", "Finance"]);
      expect(company.log.filter((call) => call === "addTeam")).toHaveLength(1);
      expect(company.emails).toEqual([{ email: "sam@acme.example", role: "member", teamIds: ["id-finance"] }]);
    });

    it("goes on the same way when the other tab finishes in the middle", async () => {
      const company = new Company();
      const calls: SetupCalls = {
        ...company.calls,
        setDomainJoin: async (enabled) => {
          await company.calls.setDomainJoin(enabled);
          company.finishedAt = "in another tab";
        },
      };
      const result = await finishSetup(plan(), calls);
      expect(result.done).toBe(true);
      expect(company.emails).toHaveLength(2);
      expect(company.finishedAt).toBe("in another tab");
    });

    it("doesn't take any other refusal for a finished setup", async () => {
      const company = new Company();
      const error = refusal(409, "conflict", "This company is still being changed.");
      company.breaks.finish = { error, when: "before", times: 1 };
      expect(await finishSetup(plan(), company.calls)).toMatchObject({ done: false, at: "finish", error });
    });
  });
});
