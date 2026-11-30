/**
 * The onboarding's steps (W54 to W61): their order, which can be skipped, how the step indicator
 * shows each one, and which screen a reload lands on, from the server's state
 * (contracts/onboarding.md, "Onboarding state"). Plain functions, tested without a browser.
 */
import type { Lookup, OnboardingResume, OnboardingState, StepName } from "./types";

export type StepId = "signup" | StepName;

export interface StepDefinition {
  id: StepId;
  label: string;
  /** Teams, People and Tools can be skipped. Company can't: it offers "Start blank" instead. */
  skippable: boolean;
}

export const STEPS: readonly StepDefinition[] = [
  { id: "signup", label: "Sign up", skippable: false },
  { id: "company", label: "Company", skippable: false },
  { id: "teams", label: "Teams", skippable: true },
  { id: "people", label: "People", skippable: true },
  { id: "tools", label: "Tools", skippable: true },
];

/** Where the flow is: one of the steps, or `done` once all of them are settled. */
export type FlowPosition = StepId | "done";

export interface StepProgress {
  current: FlowPosition;
  completed: readonly StepId[];
  skipped: readonly StepId[];
}

export type StepMark = "done" | "skipped" | "current" | "upcoming";

export interface IndicatorStep extends StepDefinition {
  number: number;
  mark: StepMark;
  /** A step reached already that Back can return to (`PATCH …/onboarding { step }`). */
  canReturn: boolean;
}

export function stepIndex(id: StepId): number {
  return STEPS.findIndex((step) => step.id === id);
}

export const isSkippable = (id: StepId): boolean => STEPS[stepIndex(id)]?.skippable ?? false;

/** The step after `id`, or `done` after Tools. */
export function nextPosition(id: StepId): FlowPosition {
  return STEPS[stepIndex(id) + 1]?.id ?? "done";
}

/** The progress the indicator shows, from the server's state (null: no workspace yet). */
export function progressFromState(state: OnboardingState | null): StepProgress {
  if (!state) return { current: "company", completed: ["signup"], skipped: [] };
  const names: StepName[] = ["company", "teams", "people", "tools"];
  const current: FlowPosition = state.step === "first_result" || state.step === "finished" ? "done" : state.step;
  return {
    current,
    completed: ["signup", ...names.filter((name) => state.steps[name] === "done")],
    skipped: names.filter((name) => state.steps[name] === "skipped"),
  };
}

/** The indicator's five steps with their marks. */
export function indicatorSteps(progress: StepProgress): IndicatorStep[] {
  return STEPS.map((step, index) => {
    let mark: StepMark;
    if (progress.current === step.id) mark = "current";
    else if (progress.completed.includes(step.id)) mark = "done";
    else if (progress.skipped.includes(step.id)) mark = "skipped";
    else if (progress.current === "done" || index < stepIndex(progress.current)) mark = "done";
    else mark = "upcoming";
    return { ...step, number: index + 1, mark, canReturn: canReturnTo(progress, step.id) };
  });
}

/**
 * Back goes to a step reached already (`PATCH …/onboarding { step }`). Sign up is behind the
 * person; Company opens again as W56, its files, since the workspace it made stays. Nothing goes
 * back once every step is settled.
 */
export function canReturnTo(progress: StepProgress, id: StepId): boolean {
  if (id === "signup" || progress.current === "done" || progress.current === id) return false;
  return progress.completed.includes(id) || progress.skipped.includes(id);
}

/** The step W56's Back (⌘[) goes to: the one before, when Back can go there. */
export function previousStep(progress: StepProgress): StepName | null {
  if (progress.current === "done" || progress.current === "signup") return null;
  const before = STEPS[stepIndex(progress.current) - 1];
  return before && before.id !== "signup" && canReturnTo(progress, before.id) ? before.id : null;
}

/** What the signed-in onboarding page shows. */
export type Screen =
  /** W55 while the lookup still reads: its checklist. */
  | { kind: "reading"; lookup: Lookup }
  /** W55: the findings to confirm. */
  | { kind: "findings"; lookup: Lookup }
  /** W63, a personal address: the company's website. */
  | { kind: "website"; lookup: Lookup | null }
  /** W63: the plain form (no website, the lookup failed, or Start blank). */
  | { kind: "plain"; lookup: Lookup | null }
  /** W56: General / Company with company.md open. */
  | { kind: "company-files"; state: OnboardingState }
  | { kind: "teams"; state: OnboardingState }
  | { kind: "people"; state: OnboardingState }
  | { kind: "tools"; state: OnboardingState }
  /** Every step settled: finish, then the first result (W61). */
  | { kind: "finish"; state: OnboardingState }
  | { kind: "finished"; state: OnboardingState };

/**
 * The screen for what `GET /v1/onboarding` says. `plain` is the person's own choice on this
 * page (Start blank, No website), which the server doesn't keep until the company is confirmed.
 */
export function screenFor(resume: Pick<OnboardingResume, "lookup" | "onboarding">, choice: { plain: boolean }): Screen {
  const state = resume.onboarding;
  if (state) {
    switch (state.step) {
      case "company":
        return { kind: "company-files", state };
      case "teams":
      case "people":
      case "tools":
        return { kind: state.step, state };
      case "first_result":
        return { kind: "finish", state };
      case "finished":
        return { kind: "finished", state };
    }
  }
  const lookup = resume.lookup;
  if (choice.plain) return { kind: "plain", lookup };
  if (!lookup || lookup.status === "needs_website") return { kind: "website", lookup };
  if (lookup.status === "failed") return { kind: "plain", lookup };
  if (lookup.status === "running" || lookup.held || !lookup.findings) return { kind: "reading", lookup };
  return { kind: "findings", lookup };
}

/** The step the indicator marks for a screen. */
export function screenStep(screen: Screen): FlowPosition {
  switch (screen.kind) {
    case "reading":
    case "findings":
    case "website":
    case "plain":
    case "company-files":
      return "company";
    case "teams":
    case "people":
    case "tools":
      return screen.kind;
    case "finish":
    case "finished":
      return "done";
  }
}

/** "About 40 s left" in the header: a rough estimate, ten seconds a step still to go. */
export function timeLeftLabel(position: FlowPosition): string | null {
  if (position === "done" || position === "signup") return null;
  return `About ${(STEPS.length - stepIndex(position)) * 10} s left`;
}
