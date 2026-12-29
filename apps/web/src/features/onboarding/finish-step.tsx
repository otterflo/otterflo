import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_PADDING } from "@/features/auth/guest-frame";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { isApiError } from "@/lib/http/errors";
import { onboardingApi, onboardingKeys } from "./api";
import { SetupProblem } from "./setup-parts";
import type { OnboardingState } from "./types";

/**
 * A setup that has nothing left to ask: it is finished, once, and the workspace opens. Somebody who
 * stopped after their people, when setup had more steps than it has now, comes here.
 */
export function FinishStep({ state }: { state: OnboardingState }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const running = useRef(false);

  async function finish() {
    if (running.current) return;
    running.current = true;
    setError(null);
    try {
      if (state.step !== "finished") {
        await onboardingApi.finish(state.workspaceId).catch((failure: unknown) => {
          // Finished in another tab.
          if (!isApiError(failure) || failure.status !== 409) throw failure;
        });
      }
      await openWorkspace(queryClient, navigate, state.workspaceId, { replace: true });
      queryClient.removeQueries({ queryKey: onboardingKeys.resume });
    } catch (failure) {
      setError(failure);
    } finally {
      running.current = false;
    }
  }
  useEffect(() => {
    void finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);

  return (
    <GuestFrame account busy={error === null}>
      {error === null ? (
        <p role="status" className="flex items-center gap-2.5 text-md">
          <Spinner variant="current" className="size-4.5" />
          Opening {state.company.shortName}…
        </p>
      ) : (
        <ShortcutScope page className={cn(SHEET, SHEET_PADDING, "items-center gap-4 text-center")}>
          <div role="alert">
            <SetupProblem error={error} fallback="Couldn't finish. Try again." slug={state.company.slug} />
          </div>
          <Button size="page" shortcut="mod+enter" onClick={() => void finish()}>
            Try again
          </Button>
        </ShortcutScope>
      )}
    </GuestFrame>
  );
}
