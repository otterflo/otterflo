import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { meQuery, queryKeys, teamsQuery, useSetActiveWorkspace } from "@/lib/api/queries";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { lookupQuery, onboardingApi, onboardingStateQuery, resumeQuery, storeState } from "./api";
import { BrandAvatar } from "./brand";
import { companyInput, findingsFromLookup } from "./company";
import { CompanyFilesStep } from "./company-files-step";
import { CompanyStep } from "./company-step";
import { emptyFindingsDraft, shownValue, isRemoved, type FindingsDraft } from "./findings";
import { FlowHeader, FlowLayout } from "./frame";
import { IncludedSpentNote, includedSpentMessage } from "@/features/spend/included";
import { NameStep } from "./name-step";
import { PeopleStep } from "./people-step";
import { readPendingSignUp, writePendingSignUp } from "./pending-signup";
import { PlainCompanyStep, emptyPlainForm, type PlainForm } from "./plain-company-step";
import { PreviewPanel } from "./preview-panel";
import { previewModel, type PreviewDraft } from "./preview";
import { WebsiteCard } from "./sign-up-page";
import { previousStep, progressFromState, screenFor, screenStep, timeLeftLabel } from "./steps";
import type { TeamRow } from "./teams";
import { TeamsStep } from "./teams-step";
import { ToolsStep, type ToolsDraft } from "./tools-step";
import type { CompanyInput, FindingValue, JoinableWorkspace, Lookup, OnboardingState, StepName } from "./types";
import { emailDomain } from "./email";
import { OnboardingAddressField, slugBlocks, slugToSend, suggestedSlug } from "@/features/workspaces/onboarding-address";
import { useSlugCheck } from "@/features/workspaces/slug-check";

/**
 * `/onboarding`, signed in: Company (W55, W56 or W63), Teams (W57), People (W58) and Tools (W59),
 * then the first result (W61) in the app. Every step is saved on the server, so a reload lands
 * where the person was (`GET /v1/onboarding`).
 */
export function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery(meQuery());
  const resume = useQuery(resumeQuery());
  const [pending] = useState(() => readPendingSignUp());
  const [plain, setPlain] = useState(pending?.plain ?? false);
  const [startedLookupId, setStartedLookupId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FindingsDraft>(emptyFindingsDraft);
  const [plainForm, setPlainForm] = useState<PlainForm>(() => emptyPlainForm());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [previewDraft, setPreviewDraft] = useState<PreviewDraft>({});
  const autoStarted = useRef(false);

  const lookupId = startedLookupId ?? resume.data?.lookup?.id ?? null;
  const polled = useQuery(lookupQuery(lookupId));
  const lookup: Lookup | null = (polled.data?.id === lookupId ? polled.data : null) ?? resume.data?.lookup ?? null;

  const resumed = resume.data?.onboarding ?? null;
  const live = useQuery(onboardingStateQuery(resumed?.workspaceId ?? null, true));
  const state: OnboardingState | null = live.data ?? resumed;
  const teams = useQuery({ ...teamsQuery(state?.workspaceId ?? ""), enabled: Boolean(state && state.steps.teams === "done") });

  // Signed in with no lookup (Google, or a reload after "Use another website"): read the
  // session's domain once. A personal address answers `needs_website`.
  useEffect(() => {
    if (!resume.data || resume.data.onboarding || resume.data.lookup || startedLookupId || plain || autoStarted.current) return;
    autoStarted.current = true;
    void onboardingApi
      .startLookup({})
      .then((started) => {
        queryClient.setQueryData(["onboarding", "lookups", started.id], started);
        setStartedLookupId(started.id);
      })
      .catch(() => setPlain(true));
  }, [resume.data, startedLookupId, plain, queryClient]);

  const findings = useMemo(() => findingsFromLookup(lookup?.findings ?? null), [lookup?.findings]);
  const screen = resume.data ? screenFor({ lookup, onboarding: state }, { plain }) : null;

  // The workspace's address (W91c): from the email domain, else the name, until they edit it.
  const [typedSlug, setTypedSlug] = useState<string | null>(null);
  const slugName = screen?.kind === "plain" ? plainForm.name : (lookup && screen ? companyInput(lookup, findings, draft).shortName : "") ?? "";
  const address = { slug: typedSlug ?? suggestedSlug(me.data?.user.email ?? "", slugName), edited: typedSlug !== null };
  const addressCheck = useSlugCheck(address.slug);
  const addressField = <OnboardingAddressField email={me.data?.user.email ?? ""} value={address} check={addressCheck} onChange={setTypedSlug} />;
  const withSlug = (input: CompanyInput): CompanyInput => {
    const slug = slugToSend(address, addressCheck);
    return slug ? { ...input, slug } : input;
  };
  const position = screen ? screenStep(screen) : "company";
  const progress = { ...progressFromState(state), current: position };
  const goBack = (step: StepName) => {
    if (!state) return;
    setError(null);
    void onboardingApi
      .goTo(state.workspaceId, step)
      .then((next) => storeState(queryClient, next))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : "Couldn't go back."));
  };
  const back = previousStep(progress);
  const onBack = back ? () => goBack(back) : null;

  // Every step settled: finish, then open the first result in the app (W61).
  const finishing = useRef(false);
  useEffect(() => {
    if (!screen || (screen.kind !== "finish" && screen.kind !== "finished")) return;
    if (screen.kind === "finished") {
      const chatId = screen.state.firstResult.chatId;
      void openWorkspace(queryClient, navigate, screen.state.workspaceId, { chat: chatId, replace: true });
      return;
    }
    if (finishing.current) return;
    finishing.current = true;
    void onboardingApi
      .finish(screen.state.workspaceId)
      .then((next) => storeState(queryClient, next))
      .catch((failure: unknown) => {
        finishing.current = false;
        setError(includedSpentMessage(failure) ?? (failure instanceof Error ? failure.message : "Couldn't finish. Try again."));
        setSpent(includedSpentMessage(failure) !== null);
      });
  }, [screen, navigate, queryClient]);

  const company = useCallback(
    async (input: CompanyInput) => {
      setBusy(true);
      setError(null);
      try {
        const next = await onboardingApi.confirmCompany(input);
        storeState(queryClient, next);
        writePendingSignUp(null);
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Couldn't make the workspace. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [queryClient],
  );

  const setTeamsDraft = useCallback((rows: TeamRow[] | null) => setPreviewDraft((previous) => ({ ...previous, teams: rows?.filter((row) => row.on && row.name.trim()) })), []);
  const setPeopleDraft = useCallback((people: { names: string[]; domainJoin: boolean } | null) => setPreviewDraft((previous) => ({ ...previous, people: people ?? undefined })), []);
  const setToolsDraft = useCallback((tools: ToolsDraft) => setPreviewDraft((previous) => ({ ...previous, database: tools.database, uploads: tools.uploads })), []);

  if (!me.data || !resume.data || !screen) {
    return (
      <main aria-busy="true" className="flex min-h-svh items-center justify-center bg-background">
        {resume.isError ? <p className="text-sm text-muted-foreground">{resume.error.message}</p> : <Spinner variant="current" className="text-muted-foreground" />}
      </main>
    );
  }

  const personName = me.data.user.name || me.data.user.email;
  const companyDraft = state ? undefined : screen.kind === "plain" ? plainPreview(plainForm) : findingsPreview(findings, draft, lookup);
  const created = (teams.data ?? []).filter((team) => !team.isGeneral).map((team) => ({ key: team.id, name: team.name, color: team.color, icon: team.icon }));
  const model = previewModel(state, personName, position, { ...previewDraft, company: companyDraft }, created.length ? created : null);
  const joinable = !state ? (resume.data.joinable?.workspaces ?? []) : [];

  let body: React.ReactNode;
  const needsName = resume.data.person?.needsName === true && !me.data.user.name;
  if (needsName) {
    body = <NameStep email={me.data.user.email} />;
  } else switch (screen.kind) {
    case "reading":
    case "findings":
      body = (
        <CompanyStep
          lookup={screen.lookup}
          findings={findings}
          draft={draft}
          onDraftChange={setDraft}
          busy={busy}
          error={error}
          address={addressField}
          addressBlocked={slugBlocks(address, addressCheck)}
          onConfirm={() => void company(withSlug(companyInput(screen.lookup, findings, draft)))}
          onStartBlank={() => {
            const name = findings.find((finding) => finding.kind === "name");
            setPlainForm((form) => ({ ...form, name: name && name.value.kind === "name" ? name.value.name : form.name }));
            setPlain(true);
          }}
          onOtherWebsite={async (website) => {
            const started = await onboardingApi.startLookup({ website });
            queryClient.setQueryData(["onboarding", "lookups", started.id], started);
            setStartedLookupId(started.id);
            setDraft(emptyFindingsDraft);
          }}
        />
      );
      break;
    case "website":
      body = (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">Your company's website</h1>
            <p className="text-sm text-muted-foreground">
              {emailDomain(me.data.user.email) ?? "That"} is a personal address. Point us at your company instead.
            </p>
          </div>
          <WebsiteCard
            email={me.data.user.email}
            personalDomain={emailDomain(me.data.user.email)}
            plain={false}
            onLookup={(started) => {
              queryClient.setQueryData(["onboarding", "lookups", started.id], started);
              setStartedLookupId(started.id);
            }}
            onPlain={() => setPlain(true)}
          />
        </div>
      );
      break;
    case "plain":
      body = (
        <PlainCompanyStep
          form={plainForm}
          onChange={setPlainForm}
          busy={busy}
          error={error}
          reason={
            screen.lookup?.status === "failed"
              ? `${screen.lookup.error?.message ?? "We couldn't read your site."} Fill in the basics.`
              : "No website to read. Fill in the basics."
          }
          onBack={screen.lookup?.status === "done" && findings.length > 0 ? () => setPlain(false) : null}
          address={addressField}
          addressBlocked={slugBlocks(address, addressCheck)}
          onSubmit={(input) => void company(withSlug(input))}
        />
      );
      break;
    case "company-files":
      body = <CompanyFilesStep state={screen.state} />;
      break;
    case "teams":
      body = <TeamsStep state={screen.state} onRowsChange={setTeamsDraft} onBack={onBack} />;
      break;
    case "people":
      body = <PeopleStep state={screen.state} onDraftChange={setPeopleDraft} onBack={onBack} />;
      break;
    case "tools":
      body = (
        <ToolsStep
          state={screen.state}
          onDraftChange={setToolsDraft}
          onBack={onBack}
          busy={busy}
          error={error}
          onDone={async (status) => {
            setBusy(true);
            setError(null);
            try {
              storeState(queryClient, await onboardingApi.setStep(screen.state.workspaceId, "tools", status));
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : "Couldn't save. Try again.");
            } finally {
              setBusy(false);
            }
          }}
        />
      );
      break;
    case "finish":
    case "finished":
      body = (
        <div className="flex flex-col items-center gap-3 pt-24 text-center">
          {error ? (
            <>
              {spent ? <IncludedSpentNote message={error} /> : <p className="text-sm text-destructive">{error}</p>}
              <Button
                onClick={() => {
                  setError(null);
                  finishing.current = false;
                  void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
                }}
              >
                Try again
              </Button>
            </>
          ) : (
            <>
              <Spinner className="size-5" />
              <p className="text-sm text-muted-foreground">Opening {state?.company.shortName ?? "your workspace"}…</p>
            </>
          )}
        </div>
      );
      break;
  }

  return (
    <FlowLayout
      header={<FlowHeader progress={needsName ? { current: "signup", completed: [], skipped: [] } : progress} personName={personName} timeLeft={timeLeftLabel(position)} onBack={state ? goBack : undefined} />}
      preview={<PreviewPanel model={model} />}
    >
      {joinable.length > 0 && !needsName ? <JoinBanner workspaces={joinable} /> : null}
      {body}
    </FlowLayout>
  );
}

/** W55's preview: what the person is about to confirm. */
function findingsPreview(findings: ReturnType<typeof findingsFromLookup>, draft: FindingsDraft, lookup: Lookup | null): PreviewDraft["company"] {
  const pick = <K extends FindingValue["kind"]>(kind: K) => {
    const finding = findings.find((item) => item.value.kind === kind);
    return finding && !isRemoved(draft, finding.kind) ? (shownValue(draft, finding) as Extract<FindingValue, { kind: K }>) : null;
  };
  const name = pick("name");
  const colours = pick("colours");
  const logo = pick("logo");
  return { name: name?.shortName ?? lookup?.domain ?? "", accent: colours?.accent ?? null, logoUrl: logo?.previewUrl ?? null, plain: false };
}

function plainPreview(form: PlainForm): PreviewDraft["company"] {
  return { name: form.name.trim().split(/\s+/)[0] ?? "", accent: form.accent, logoUrl: form.logo?.previewUrl ?? null, plain: true };
}

/** Someone at the same company made a workspace already, with domain join on: join it instead. */
function JoinBanner({ workspaces }: { workspaces: JoinableWorkspace[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setActive = useSetActiveWorkspace();
  const [joining, setJoining] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1.5">
      {workspaces.slice(0, 3).map((workspace) => (
        <div key={workspace.id} className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
          <BrandAvatar name={workspace.name} size={24} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{workspace.name} is on Otterflo already</span>
            <span className="text-xs text-muted-foreground">
              {workspace.members} {workspace.members === 1 ? "member" : "members"}. Join as a member instead of making another workspace.
            </span>
          </div>
          <Button
            variant="outline"
            loading={joining === workspace.id}
            disabled={joining !== null}
            onClick={() => {
              setJoining(workspace.id);
              void onboardingApi
                .join(workspace.id)
                .then(() => setActive.mutateAsync(workspace.id))
                .then(() => openWorkspace(queryClient, navigate, workspace.id))
                .catch((failure: unknown) => setProblem(failure instanceof Error ? failure.message : "Couldn't join."))
                .finally(() => setJoining(null));
            }}
          >
            Join
          </Button>
        </div>
      ))}
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}
