/**
 * W61's numbers: "Email to first answer" and the setup list, from the finished onboarding state.
 */
import type { OnboardingState } from "./types";

/** `0:52`, `12:05`, `1:02:09`. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** The timer: the server's seconds once the first answer is in, else time since sign-up. */
export function timerLabel(timer: OnboardingState["timer"], now: number): string {
  if (timer.seconds !== null) return clock(timer.seconds);
  if (timer.firstAnswerAt) return clock((Date.parse(timer.firstAnswerAt) - Date.parse(timer.signedUpAt)) / 1000);
  return clock((now - Date.parse(timer.signedUpAt)) / 1000);
}

export interface SetupRow {
  key: string;
  label: string;
  state: "done" | "running" | "open";
  detail?: string;
  /** A settings page of the workspace, or back to setup (`/onboarding`). */
  link?: { page: "models" | "connections" | "members" | "teams" | "onboarding"; label: string };
}

const RUNNING = new Set(["queued", "running", "waiting_approval"]);

export function setupRows(state: OnboardingState): SetupRow[] {
  const rows: SetupRow[] = [];
  // Before setup ends, a step not done yet is finished in setup, not in Settings.
  const later = (link: NonNullable<SetupRow["link"]>): NonNullable<SetupRow["link"]> => (state.finishedAt ? link : { page: "onboarding", label: "Set up" });
  const companyFiles = state.company.files.filter((path) => path.startsWith(`${state.company.folder}/`)).length;
  rows.push(
    RUNNING.has(state.knowledge.status)
      ? { key: "company", label: "Company files", state: "running", detail: "Writing" }
      : { key: "company", label: "Company files", state: "done", detail: String(companyFiles) },
  );
  rows.push(
    state.steps.teams === "done"
      ? { key: "teams", label: "Teams", state: "done", detail: String(state.teams.created.length) }
      : { key: "teams", label: "Teams", state: "open", link: later({ page: "teams", label: "Add" }) },
  );
  rows.push(
    state.steps.people === "done"
      ? { key: "people", label: "People", state: "done", detail: state.people.domainJoin && state.people.domain ? `${state.people.domain} can join` : "Invited" }
      : { key: "people", label: "People", state: "open", link: later({ page: "members", label: "Invite" }) },
  );
  const data = [state.tools.sourceId ? "database" : null, state.tools.uploads ? "files" : null].filter(Boolean);
  rows.push(
    data.length > 0
      ? { key: "data", label: data.length === 2 ? "Database and files" : data[0] === "database" ? "Database" : "Files", state: "done", detail: state.tools.sourceId ? "Masked" : "Uploads" }
      : { key: "data", label: "Database, files", state: "open", link: later({ page: "connections", label: "Add" }) },
  );
  if (state.firstResult.status === "skipped" || state.firstResult.status === "needs_model") {
    rows.push({ key: "answer", label: "First answer needs a model", state: "open", link: { page: "models", label: "Add" } });
  } else if (RUNNING.has(state.firstResult.status)) {
    rows.push({ key: "answer", label: "Otterflo agent", state: "running", detail: state.firstResult.status === "waiting_approval" ? "Waiting for you" : "Answering" });
  } else if (state.firstResult.status === "finished") {
    rows.push({ key: "answer", label: "First answer", state: "done" });
  } else if (state.firstResult.status === "failed" || state.firstResult.status === "stopped") {
    rows.push({ key: "answer", label: "First answer didn't finish", state: "open" });
  }
  return rows;
}
