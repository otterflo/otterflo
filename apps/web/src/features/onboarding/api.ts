/**
 * The onboarding's calls (contracts/onboarding.md): the lookup, the state to resume, each step,
 * and finishing. Sign-up's email codes go through the Better Auth client (`emailOtp`).
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { isApiError } from "@/lib/http/errors";
import type {
  CompanyChange,
  CompanyInput,
  DomainJoin,
  Lookup,
  OnboardingCapabilities,
  OnboardingResume,
  OnboardingState,
  PeopleSuggestions,
  StepName,
  SuggestedTeam,
  TeamsInput,
  TeamsResult,
} from "./types";
import { turnstileHeaders } from "@/features/auth/turnstile-client";

const ws = (id: string) => `/v1/workspaces/${encodeURIComponent(id)}`;

export const onboardingApi = {
  capabilities: () => api.request<OnboardingCapabilities>("GET", "/v1/onboarding/capabilities"),
  resume: () => api.request<OnboardingResume>("GET", "/v1/onboarding"),
  startLookup: (input: { email?: string; website?: string }) => api.request<Lookup>("POST", "/v1/onboarding/lookups", input),
  getLookup: (lookupId: string) => api.request<Lookup>("GET", `/v1/onboarding/lookups/${encodeURIComponent(lookupId)}`),
  confirmCompany: (input: CompanyInput) => api.request<OnboardingState>("POST", "/v1/onboarding/company", input),
  /** The company while its setup is open (Back, then Continue): all of a change lands, or none of it. */
  changeCompany: (workspaceId: string, input: CompanyChange) => api.request<OnboardingState>("PATCH", `${ws(workspaceId)}/onboarding/company`, input),
  getState: (workspaceId: string) => api.request<OnboardingState>("GET", `${ws(workspaceId)}/onboarding`),
  /** Back: to a step reached already. */
  goTo: (workspaceId: string, step: StepName) => api.request<OnboardingState>("PATCH", `${ws(workspaceId)}/onboarding`, { step }),
  setStep: (workspaceId: string, step: StepName, status: "done" | "skipped") =>
    api.request<OnboardingState>("POST", `${ws(workspaceId)}/onboarding/steps/${step}`, { status }),
  startKnowledge: (workspaceId: string) => api.request<OnboardingState>("POST", `${ws(workspaceId)}/onboarding/knowledge`),
  suggestedTeams: (workspaceId: string) =>
    api.request<{ businessType: string; suggested: SuggestedTeam[] }>("GET", `${ws(workspaceId)}/onboarding/teams`),
  createTeams: (workspaceId: string, input: TeamsInput) => api.request<TeamsResult>("POST", `${ws(workspaceId)}/onboarding/teams`, input),
  people: (workspaceId: string) => api.request<PeopleSuggestions>("GET", `${ws(workspaceId)}/onboarding/people`),
  setDomainJoin: (workspaceId: string, enabled: boolean) => api.request<DomainJoin>("PUT", `${ws(workspaceId)}/domain-join`, { enabled }),
  join: (workspaceId: string) => api.request<{ id: string; name: string; slug: string; role: "member" }>("POST", `${ws(workspaceId)}/join`),
  finish: (workspaceId: string) => api.request<OnboardingState>("POST", `${ws(workspaceId)}/onboarding/finish`),
};

/** Better Auth calls answer `{ data, error }`; this throws the error with its code. */
async function unwrap<T>(call: Promise<{ data: T; error: null } | { data: null; error: { code?: string; message?: string } }>): Promise<T> {
  const result = await call;
  if (result.error) throw Object.assign(new Error(authErrorMessage(result.error)), { code: result.error.code });
  return result.data as T;
}

/** Emails a six-digit code (contracts/onboarding.md, "Sign up"), with the Turnstile token when the server asks for one. */
export const sendCode = (email: string, turnstileToken?: string | null) =>
  unwrap(authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in", fetchOptions: { headers: turnstileHeaders(turnstileToken) } }));

/** Checks the code: signs in, and a new address gets a verified account. */
export const signInWithCode = (email: string, otp: string) => unwrap(authClient.signIn.emailOtp({ email, otp }));

// Queries --------------------------------------------------------------------------------

export const onboardingKeys = {
  capabilities: ["onboarding", "capabilities"] as const,
  resume: ["onboarding", "resume"] as const,
  lookup: (lookupId: string) => ["onboarding", "lookups", lookupId] as const,
  state: (workspaceId: string) => ["workspaces", workspaceId, "onboarding"] as const,
  teams: (workspaceId: string) => ["workspaces", workspaceId, "onboarding", "teams"] as const,
  people: (workspaceId: string) => ["workspaces", workspaceId, "onboarding", "people"] as const,
};

const NO_CAPABILITIES: OnboardingCapabilities = { google: false, emailCodes: false, enrichment: false, includedModels: false };

/** What this server offers. An API without onboarding offers nothing, so the old sign-up shows. */
export const capabilitiesQuery = () =>
  queryOptions({
    queryKey: onboardingKeys.capabilities,
    queryFn: async () => {
      try {
        return { ...NO_CAPABILITIES, ...(await onboardingApi.capabilities()) };
      } catch (error) {
        if (isApiError(error, "not_found")) return NO_CAPABILITIES;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

export const resumeQuery = () => queryOptions({ queryKey: onboardingKeys.resume, queryFn: () => onboardingApi.resume(), staleTime: 2_000 });

/** What `GET /v1/onboarding` says, or null on an API without onboarding (404). For route guards. */
export async function onboardingResume(queryClient: QueryClient): Promise<OnboardingResume | null> {
  try {
    return await queryClient.ensureQueryData(resumeQuery());
  } catch (error) {
    if (isApiError(error, "not_found")) return null;
    throw error;
  }
}

/** Every 500 ms until the lookup is done or failed (contracts/onboarding.md, "Polling"). Somebody whose address isn't confirmed never sees what it found, so `verified: false` doesn't wait for that. */
export const lookupQuery = (lookupId: string | null, { verified = true } = {}) =>
  queryOptions({
    queryKey: onboardingKeys.lookup(lookupId ?? ""),
    queryFn: () => onboardingApi.getLookup(lookupId!),
    enabled: Boolean(lookupId),
    refetchInterval: (query) => {
      const lookup = query.state.data;
      if (!lookup || lookup.status === "running") return 500;
      // Done but held: the findings come once the code is checked.
      return verified && lookup.held && lookup.status === "done" ? 2_000 : false;
    },
  });

/** A workspace's setup, for its owners and admins. */
export const onboardingStateQuery = (workspaceId: string | null) =>
  queryOptions({ queryKey: onboardingKeys.state(workspaceId ?? ""), queryFn: () => onboardingApi.getState(workspaceId!), enabled: Boolean(workspaceId) });

export const suggestedTeamsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: onboardingKeys.teams(workspaceId), queryFn: () => onboardingApi.suggestedTeams(workspaceId) });

export const peopleQuery = (workspaceId: string) => queryOptions({ queryKey: onboardingKeys.people(workspaceId), queryFn: () => onboardingApi.people(workspaceId) });

/** Puts a new state where every screen reads it: the workspace's, and the resume answer's. */
export function storeState(queryClient: QueryClient, state: OnboardingState) {
  queryClient.setQueryData(onboardingKeys.state(state.workspaceId), state);
  queryClient.setQueryData<OnboardingResume>(onboardingKeys.resume, (resume) => (resume ? { ...resume, onboarding: state } : resume));
}
