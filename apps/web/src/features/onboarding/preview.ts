/**
 * What the "Your workspace" panel shows (./preview-panel.tsx), from the onboarding state and what
 * the person is changing on the current step, so the panel fills in as they go.
 */
import type { TeamColor } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { apiUrl } from "./company";
import type { FlowPosition } from "./steps";
import type { OnboardingState, RunStatus } from "./types";

export type PreviewFileState = "pending" | "writing" | "written" | "needs_model";

export interface PreviewModel {
  name: string;
  accent: string | null;
  logoUrl: string | null;
  role: string;
  personName: string;
  company: {
    state: "pending" | "writing" | "ready" | "brand_only";
    /** "On confirm", "Writing", "4 files", "brand only". */
    note: string;
    files: Array<{ name: string; state: PreviewFileState }>;
  };
  /** Null until the Teams step: a dashed placeholder. */
  teams: Array<{ key: string; name: string; color: TeamColor; icon: string }> | null;
  people: { invited: number; initials: string[]; domainJoin: string | null } | null;
  connections: Array<{ name: string; status: string; color: string; tone: "muted" | "agent" | "success" }> | null;
  connectionsPlaceholder: string;
  /** The part the current step is changing, tinted. */
  highlight: "teams" | "people" | "connections" | null;
  /** With a model, the first answer starts at Company confirm and can be opened early (W61). */
  /** The first answer's chat, in the workspace onboarding made. */
  firstAnswer: { chatId: string; workspaceId: string; ready: boolean } | null;
}

/** What the current step adds before it is saved. */
export interface PreviewDraft {
  company?: { name: string; accent: string | null; logoUrl: string | null; plain: boolean };
  teams?: ReadonlyArray<{ key: string; name: string; color: TeamColor; icon: string }>;
  people?: { names: readonly string[]; domainJoin: boolean };
  database?: { name: string; status: string } | null;
  uploads?: number;
}

const WRITING: readonly RunStatus[] = ["queued", "running", "waiting_approval"];

/** The Company folder's files, as the knowledge run leaves them (contracts/onboarding.md, "Company"). */
export function companyFiles(state: OnboardingState): Array<{ name: string; state: PreviewFileState }> {
  const has = (name: string) => state.company.files.some((path) => path.endsWith(`/Company/${name}`));
  const writing = WRITING.includes(state.knowledge.status);
  const waits = state.knowledge.status === "needs_model" || (state.knowledge.status === "not_started" && !state.model.usable);
  const voice: PreviewFileState = has("voice.md") ? "written" : writing ? "writing" : waits ? "needs_model" : "pending";
  // voice.md is written from the site: a company without one never gets it, unless someone writes it.
  const showVoice = Boolean(state.company.website) || has("voice.md") || writing;
  return [
    { name: "company.md", state: has("company.md") ? "written" : writing ? "writing" : "pending" },
    ...(showVoice ? [{ name: "voice.md", state: voice }] : []),
    { name: "brand/", state: state.company.files.some((path) => path.includes("/Company/brand/")) ? "written" : "pending" },
  ];
}

export function previewModel(
  state: OnboardingState | null,
  personName: string,
  position: FlowPosition,
  draft: PreviewDraft = {},
  teamsCreated: ReadonlyArray<{ key: string; name: string; color: TeamColor; icon: string }> | null = null,
): PreviewModel {
  const company = state
    ? { name: state.company.shortName, accent: state.company.colors[0] ?? null, logoUrl: state.company.logo ? apiUrl(state.company.logo.url) : null, plain: !state.company.website }
    : (draft.company ?? null);

  let companyState: PreviewModel["company"]["state"];
  let files: PreviewModel["company"]["files"];
  if (!state) {
    const plain = draft.company?.plain ?? false;
    companyState = plain ? "brand_only" : "pending";
    // No website: voice.md has nothing to be written from.
    files = plain
      ? [
          { name: "company.md", state: "pending" },
          { name: "brand/", state: "pending" },
        ]
      : [
          { name: "company.md", state: "pending" },
          { name: "voice.md", state: "pending" },
          { name: "brand/", state: "pending" },
        ];
  } else {
    files = companyFiles(state);
    const written = state.company.files.filter((path) => path.includes("/Company/")).length;
    companyState = files.some((file) => file.state === "writing") ? "writing" : files.some((file) => file.state === "needs_model") ? "brand_only" : "ready";
    if (companyState === "ready" && position !== "company") files = [];
    const note = { pending: "On confirm", writing: "Writing", ready: `${written} ${written === 1 ? "file" : "files"}`, brand_only: "basics only" }[companyState];
    return finish(note);
  }
  return finish({ pending: "On confirm", writing: "Writing", ready: "", brand_only: "basics only" }[companyState]);

  function finish(note: string): PreviewModel {
    // A step's draft shows only while the person is on it: a skipped step leaves nothing behind.
    const teams = (position === "teams" ? draft.teams : undefined) ?? teamsCreated;
    const peopleSettled = state ? state.steps.people !== "pending" : false;
    const peopleDraft = position === "people" ? draft.people : undefined;
    const people = peopleDraft
      ? {
          invited: peopleDraft.names.length,
          initials: peopleDraft.names.map((name) => initials(name)),
          domainJoin: peopleDraft.domainJoin && state?.people.domain ? state.people.domain : null,
        }
      : peopleSettled && state
        ? { invited: 0, initials: [], domainJoin: state.people.domainJoin ? state.people.domain : null }
        : null;

    const connections: NonNullable<PreviewModel["connections"]> = [];
    if (position === "tools" && draft.database) connections.push({ name: draft.database.name, status: draft.database.status, color: "#4169E1", tone: "muted" });
    else if (state?.tools.sourceId) connections.push({ name: "Database", status: "Connected", color: "#4169E1", tone: "success" });
    if (position === "tools" && draft.uploads) connections.push({ name: `${draft.uploads} ${draft.uploads === 1 ? "file" : "files"}`, status: "Uploads", color: "#8E8E96", tone: "muted" });
    else if (state?.tools.uploads) connections.push({ name: "Uploads", status: "General", color: "#8E8E96", tone: "muted" });

    return {
      name: company?.name ?? "",
      accent: company?.accent ?? null,
      logoUrl: company?.logoUrl ?? null,
      role: "Owner",
      personName,
      company: { state: companyState, note, files },
      teams: teams && teams.length > 0 ? teams.map(({ key, name, color, icon }) => ({ key, name, color, icon })) : null,
      people,
      connections: connections.length ? connections : null,
      connectionsPlaceholder: "Database and files · step 5",
      firstAnswer: state?.firstResult.chatId ? { chatId: state.firstResult.chatId, workspaceId: state.workspaceId, ready: state.timer.firstAnswerAt !== null || state.firstResult.status === "finished" } : null,
      highlight:
        position === "teams" && draft.teams
          ? "teams"
          : position === "people" && peopleDraft
            ? "people"
            : position === "tools" && connections.length
              ? "connections"
              : null,
    };
  }
}
