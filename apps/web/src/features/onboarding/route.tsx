import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_PADDING, type GuestFrameProps } from "@/features/auth/guest-frame";
import { homeWorkspace } from "@/features/workspaces/last-workspace";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { meQuery } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { at, pathIn } from "@/lib/links";
import { resumeQuery, storeState } from "./api";
import { CompanyStep } from "./company-step";
import { CreateWorkspacePage } from "./create-workspace";
import { FinishStep } from "./finish-step";
import { FoldersStep } from "./folders-step";
import { JoinBanner } from "./join-banner";
import { NameStep } from "./name-step";
import { readPendingSignUp } from "./pending-signup";
import type { OnboardingResume } from "./types";

/**
 * `/onboarding`: a new company in two steps, its website and then its folders and people. The server
 * keeps where somebody is (`GET /v1/onboarding`), so a reload lands there again.
 */
export function OnboardingRoute() {
  return <WithSetup>{(setup) => <Setup {...setup} />}</WithSetup>;
}

/** `/workspaces/new`: one more company, for somebody who has a workspace. Once it is made it goes on at `/onboarding`. */
export function NewWorkspaceRoute() {
  return <WithSetup>{(setup) => <AnotherCompany {...setup} />}</WithSetup>;
}

interface SetupProps {
  me: Me;
  resume: OnboardingResume;
}

/**
 * What both pages need to know first, and a name for whoever has none yet. It is asked once for the
 * page: what somebody types must not be answered by a newer state from another tab. An API without
 * onboarding has one form instead.
 */
function WithSetup({ children }: { children: (setup: SetupProps) => ReactNode }) {
  const me = useQuery(meQuery());
  // Where the route has asked in vain already, the page says so at once.
  const resume = useQuery({ ...resumeQuery(), refetchOnWindowFocus: false, refetchOnReconnect: false, retryOnMount: false });
  if (isApiError(resume.error, "not_found")) return <CreateWorkspacePage />;
  if (!me.data || !resume.data) {
    return <Waiting error={me.error ?? resume.error} trying={me.isFetching || resume.isFetching} onAgain={() => void Promise.all([me.refetch(), resume.refetch()])} />;
  }
  if (resume.data.person.needsName && !me.data.user.name) return <NameStep email={me.data.user.email} />;
  return children({ me: me.data, resume: resume.data });
}

function Setup({ me, resume }: SetupProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending] = useState(() => readPendingSignUp());
  const state = resume.onboarding;
  const back = useWayBack(me, state?.workspaceId);

  switch (state?.step) {
    case "teams":
    case "people":
      return <FoldersStep key={state.workspaceId} person={me.user} state={state} back={back} />;
    case "tools":
    case "first_result":
    case "finished":
      return <FinishStep key={state.workspaceId} state={state} />;
    default:
      return (
        <CompanyStep
          key={state?.workspaceId ?? "new"}
          person={me.user}
          resume={resume}
          plain={pending?.plain}
          back={back}
          above={state ? null : <JoinBanner workspaces={resume.joinable?.workspaces ?? []} />}
          onDone={(next) => storeState(queryClient, next)}
          onElsewhere={(workspaceId) => void openWorkspace(queryClient, navigate, workspaceId, { replace: true })}
        />
      );
  }
}

function AnotherCompany({ me, resume }: SetupProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <CompanyStep
      another
      person={me.user}
      resume={resume}
      back={useWayBack(me)}
      onDone={(state) => {
        storeState(queryClient, state);
        void navigate({ to: "/onboarding", replace: true });
      }}
      onElsewhere={(workspaceId) => void openWorkspace(queryClient, navigate, workspaceId, { replace: true })}
    />
  );
}

/** The way back to the workspace they came from. Somebody whose first company this is has none. */
function useWayBack(me: Me, settingUp?: string): GuestFrameProps["back"] {
  const navigate = useNavigate();
  const workspaces = me.workspaces.filter(({ id }) => id !== settingUp);
  if (workspaces.length === 0) return undefined;
  const from = homeWorkspace({ workspaces });
  return from
    ? { label: `Back to ${from.name}`, onClick: () => void navigate({ to: pathIn(from.slug, at.home()), search: {} }) }
    : { label: "Back to your workspaces", onClick: () => void navigate({ to: "/workspaces", search: {} }) };
}

/** Until it is known which step this is. */
function Waiting({ error, trying, onAgain }: { error: Error | null; trying: boolean; onAgain: () => void }) {
  if (!error) return <GuestFrame busy />;
  return (
    <GuestFrame account>
      <section aria-label="Setting up" className={cn(SHEET, SHEET_PADDING, "items-center gap-4 text-center")}>
        <p role="alert" className="text-sm text-destructive">
          {failureText(error, "Couldn't open the setup.")}
        </p>
        <Button size="page" loading={trying} onClick={onAgain}>
          Try again
        </Button>
      </section>
    </GuestFrame>
  );
}
