/**
 * What Continue does on a new company's second step (contracts/onboarding.md): it makes the team
 * folders, sends the invitations, sets who may join, and finishes.
 *
 * Any of those calls can fail by itself, so what went through is handed back as `SetupProgress`
 * and given again with the next try. That try goes on from there: a folder isn't made twice, and
 * nobody gets a second email.
 */
import type { CreateInvitationInput, Invitation, InvitationRole, Team, TeamColor } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import type { OnboardingState, TeamsInput, TeamsResult } from "./types";

export type PlannedFolder = TeamsInput["teams"][number] & {
  /** What the people below name their folder by. */
  key: string;
  color: TeamColor;
  /** Set when the folder is there already. */
  teamId?: string;
  /** Typed, renamed or switched on by the person, not only suggested. */
  own?: boolean;
};

export interface PlannedPerson {
  /** In lower case. */
  email: string;
  role: InvitationRole;
  /** A folder's `key`, or null for General alone, where everyone is. */
  folder: string | null;
}

export interface SetupPlan {
  /** The folders this company should have besides General, made already or not. */
  folders: readonly PlannedFolder[];
  people: readonly PlannedPerson[];
  /** Whether people with the company's own email may join by themselves: as it is, and as it should be. Null without such a domain. */
  domainJoin: { now: boolean; wanted: boolean } | null;
}

/** What became of one person's invitation. */
export type InviteOutcome = { out: true } | { out: false; reason: string };

export interface SetupProgress {
  /** The ids of the folders made so far, by `key`. */
  folders: Readonly<Record<string, string>>;
  /** By address. */
  people: Readonly<Record<string, InviteOutcome>>;
}

export const NOTHING_DONE: SetupProgress = { folders: {}, people: {} };

/** The calls, given from outside so that each of them can be made to fail in a test. */
export interface SetupCalls {
  state(): Promise<OnboardingState>;
  createTeams(input: TeamsInput): Promise<TeamsResult>;
  teams(): Promise<readonly Team[]>;
  /** One folder, made as on any other day: for when setup is over. */
  addTeam(folder: PlannedFolder): Promise<Pick<Team, "id">>;
  setStep(step: "teams" | "people", status: "done" | "skipped"): Promise<unknown>;
  /** The invitations nobody has answered yet. */
  invitations(): Promise<readonly Pick<Invitation, "email">[]>;
  invite(input: CreateInvitationInput): Promise<unknown>;
  setDomainJoin(enabled: boolean): Promise<unknown>;
  finish(): Promise<unknown>;
}

export interface SetupOptions {
  /** What an earlier try got done. */
  before?: SetupProgress;
  /** Go on without the people whose invitation was refused. */
  withoutRefused?: boolean;
  /** Called whenever something has gone through, or an invitation was refused. */
  onProgress?: (progress: SetupProgress) => void;
}

export type SetupResult =
  | { done: true; progress: SetupProgress }
  /** `error` is null when only invitations were refused: `progress.people` says which, and why. */
  | { done: false; at: "folders" | "people" | "domain" | "finish"; error: unknown; progress: SetupProgress };

/** Each call waits for its email to be sent, so a few go side by side. */
const INVITATIONS_AT_ONCE = 4;

export async function finishSetup(plan: SetupPlan, calls: SetupCalls, options: SetupOptions = {}): Promise<SetupResult> {
  let progress = options.before ?? NOTHING_DONE;
  const note = (change: Partial<SetupProgress>) => {
    progress = { ...progress, ...change };
    options.onProgress?.(progress);
  };

  let at: Extract<SetupResult, { done: false }>["at"] = "folders";
  try {
    const { step, steps } = await calls.state();
    /** Setup was finished in another tab. What only setup does is left out; the folders and people somebody picked here by hand still come. */
    let over = step === "finished";
    const duringSetup = async (call: () => Promise<void>) => {
      if (over) return;
      try {
        await call();
      } catch (error) {
        const refused = isApiError(error) && error.status === 409;
        if (!refused || (await calls.state()).step !== "finished") throw error;
        over = true;
      }
    };

    const missing = plan.folders.filter((folder) => !folder.teamId && !progress.folders[folder.key]);
    await duringSetup(async () => {
      if (missing.length) {
        const made = await calls.createTeams({ teams: missing.map(({ name, color, icon, starters }) => ({ name, color, icon, starters })) });
        note({ folders: { ...progress.folders, ...sameNames(missing, made.teams) } });
      } else if (steps.teams === "pending") {
        await calls.setStep("teams", plan.folders.length ? "done" : "skipped");
      }
    });

    if (over && missing.length) {
      note({ folders: { ...progress.folders, ...sameNames(missing, await calls.teams()) } });
      for (const folder of missing) {
        if (!folder.own || progress.folders[folder.key]) continue;
        const { id } = await calls.addTeam(folder);
        note({ folders: { ...progress.folders, [folder.key]: id } });
      }
    }

    at = "people";
    const folderId = (key: string | null) => (key === null ? undefined : (plan.folders.find((folder) => folder.key === key)?.teamId ?? progress.folders[key]));
    const toAsk = plan.people.filter(({ email }) => {
      const outcome = progress.people[email];
      return options.withoutRefused ? !outcome : !outcome?.out;
    });
    if (toAsk.length) {
      // Inviting someone again takes the first invitation back and sends a second email. An answer
      // that was lost on the way, or another tab, can have invited them, so look before each try.
      const invited = new Set((await calls.invitations()).map(({ email }) => email.toLowerCase()));
      let nobodyElse: string | null = null;
      await inTurns(toAsk, INVITATIONS_AT_ONCE, async ({ email, role, folder }) => {
        let outcome: InviteOutcome = { out: true };
        if (!invited.has(email)) {
          if (nobodyElse !== null) outcome = { out: false, reason: nobodyElse };
          else {
            const teamId = folderId(folder);
            try {
              await calls.invite({ email, role, ...(teamId ? { teamIds: [teamId] } : {}) });
            } catch (error) {
              // 409: they are a member already, so there is nothing left to do for them.
              if (!(isApiError(error) && error.status === 409)) {
                outcome = { out: false, reason: reasonOf(error) };
                if (meetsEveryone(error)) nobodyElse = outcome.reason;
              }
            }
          }
        }
        note({ people: { ...progress.people, [email]: outcome } });
      });
      if (toAsk.some(({ email }) => !progress.people[email]?.out)) return { done: false, at, error: null, progress };
    }

    at = "domain";
    const join = plan.domainJoin;
    if (join && join.now !== join.wanted) await duringSetup(async () => void (await calls.setDomainJoin(join.wanted)));

    at = "finish";
    await duringSetup(async () => {
      if (steps.people === "pending") {
        const letIn = Boolean(join?.wanted) || plan.people.some(({ email }) => progress.people[email]?.out);
        await calls.setStep("people", letIn ? "done" : "skipped");
      }
      await calls.finish();
    });
    return { done: true, progress };
  } catch (error) {
    return { done: false, at, error, progress };
  }
}

/** Matches folders to the teams of the same name, as the API does: upper and lower case don't count. */
function sameNames(folders: readonly PlannedFolder[], teams: readonly Team[]): Record<string, string> {
  const ids = new Map(teams.map((team) => [team.name.trim().toLowerCase(), team.id]));
  return Object.fromEntries(
    folders.flatMap((folder) => {
      const id = ids.get(folder.name.trim().toLowerCase());
      return id ? [[folder.key, id]] : [];
    }),
  );
}

const reasonOf = (error: unknown) => failureText(error, "That didn't work. Try again.");

/** A refusal the next person would meet too: no connection, signed out, or too many emails for one day. */
const meetsEveryone = (error: unknown) => isApiError(error) && [0, 401, 403, 429].includes(error.status);

/** `work` on each item, in order, at most `limit` at a time. */
async function inTurns<Item>(items: readonly Item[], limit: number, work: (item: Item) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}
