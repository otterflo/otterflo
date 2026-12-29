import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { useSetActiveWorkspace } from "@/lib/api/queries";
import { failureText } from "@/lib/http/failure-text";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { onboardingApi } from "./api";
import { BrandAvatar } from "./brand";
import type { JoinableWorkspace } from "./types";

/** Joins a workspace that lets in everyone with their work address (contracts/onboarding.md, "Domain join"). */
export function useJoin(): (workspaceId: string) => Promise<void> {
  const setActive = useSetActiveWorkspace();
  return async (workspaceId) => {
    await onboardingApi.join(workspaceId);
    await setActive.mutateAsync(workspaceId);
  };
}

/** Someone at the same company made a workspace already, with domain join on: join it instead. */
export function JoinBanner({ workspaces }: { workspaces: readonly JoinableWorkspace[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const joinWorkspace = useJoin();
  const [joining, setJoining] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (workspaces.length === 0) return null;

  async function join(workspaceId: string) {
    setJoining(workspaceId);
    setProblem(null);
    try {
      await joinWorkspace(workspaceId);
      await openWorkspace(queryClient, navigate, workspaceId);
    } catch (failure) {
      setProblem(failureText(failure, "Couldn't join."));
    } finally {
      setJoining(null);
    }
  }

  return (
    <section aria-label="Your company is on Otterflo" className="flex flex-col rounded-[14px] border border-guest-line bg-card px-4">
      {workspaces.slice(0, 3).map((workspace) => (
        <div key={workspace.id} className="flex items-center gap-3 border-border py-3 not-first:border-t">
          <BrandAvatar name={workspace.name} size={24} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span title={workspace.name} className="truncate text-sm font-medium">
              <bdi>{workspace.name}</bdi> is on Otterflo already
            </span>
            <span className="text-xs text-muted-foreground">
              {workspace.members} {workspace.members === 1 ? "member" : "members"}. Join as a member instead of making another workspace.
            </span>
          </div>
          <Button variant="outline" className="max-sm:h-11" loading={joining === workspace.id} disabled={joining !== null} onClick={() => void join(workspace.id)}>
            Join
          </Button>
        </div>
      ))}
      <p role="alert" className="pb-3 text-xs text-destructive empty:hidden">
        {problem}
      </p>
    </section>
  );
}
