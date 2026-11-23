import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Clock01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamGradient } from "@otterflo/ui/lib/team-colors";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { api } from "@/lib/api";
import { meQuery, queryKeys } from "@/lib/api/queries";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { isApiError } from "@/lib/http/errors";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { peopleLabel } from "./format";
import { inviteExpiry, inviteView, maskEmail, unavailableText, type InvitePreview, type InviteProblem } from "./invite";
import { PersonAvatar } from "./settings-page";

/** Better Auth client calls answer `{ data, error }`; this throws the error with its message. */
async function unwrap<T>(call: Promise<{ data: T | null; error: { message?: string; code?: string } | null }>): Promise<T> {
  const result = await call;
  if (result.error) throw new Error(authErrorMessage(result.error));
  return result.data as T;
}

/** The invite's preview (works signed out), or why there is none. */
export async function loadInvite(invitationId: string): Promise<{ preview: InvitePreview | null; problem: InviteProblem | null }> {
  try {
    const preview = await api.request<InvitePreview>("GET", `/v1/invitations/${encodeURIComponent(invitationId)}`);
    return { preview, problem: null };
  } catch (error) {
    if (isApiError(error, "not_found")) return { preview: null, problem: { kind: "not_found" } };
    if (isApiError(error, "rate_limited")) {
      return { preview: null, problem: { kind: "rate_limited", message: "Too many tries. Wait a minute, then try again." } };
    }
    const message = error instanceof Error ? error.message : "Couldn't load the invite.";
    return { preview: null, problem: { kind: "failed", message } };
  }
}

/** W25, /invite/:invitationId: join a workspace from an emailed invite. */
export function InvitePage() {
  const { invitationId } = useParams({ strict: false }) as { invitationId: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery({ ...meQuery(), retry: false });
  const signedOut = isApiError(me.error, "unauthorized");
  const meKnown = me.data ?? (signedOut ? null : undefined);
  const myWorkspaceIds = me.data?.workspaces.map((workspace) => workspace.id) ?? [];

  // Whether this is the invitee comes from the session, so each person gets their own preview.
  const invite = useQuery({
    queryKey: ["invitations", invitationId, "preview", me.data?.user.id ?? null],
    queryFn: () => loadInvite(invitationId),
    enabled: meKnown !== undefined,
    retry: false,
  });

  const view = inviteView({
    me: meKnown === undefined ? undefined : meKnown ? { email: me.data!.user.email, workspaceIds: myWorkspaceIds } : null,
    preview: invite.data?.preview ?? undefined,
    problem: invite.data?.problem ?? null,
  });

  const [declined, setDeclined] = useState(false);
  const here = `/invite/${invitationId}`;

  const openWorkspace = useMutation({
    mutationFn: (workspaceId: string) => unwrap(authClient.organization.setActive({ organizationId: workspaceId })),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      void navigate({ to: "/", search: {} });
    },
  });

  // Already in the workspace: go straight to it.
  useEffect(() => {
    if (view.kind === "member" && openWorkspace.isIdle) openWorkspace.mutate(view.workspaceId);
  }, [view, openWorkspace]);

  const accept = useMutation({
    mutationFn: async () => {
      await unwrap(authClient.organization.acceptInvitation({ invitationId }));
      const workspaceId = invite.data?.preview?.workspace?.id;
      if (workspaceId) await unwrap(authClient.organization.setActive({ organizationId: workspaceId }));
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      void navigate({ to: "/", search: {} });
    },
    onError: (error) => toast.error("Couldn't join", { description: error.message }),
  });

  const decline = useMutation({
    mutationFn: () => unwrap(authClient.organization.rejectInvitation({ invitationId })),
    onSuccess: () => setDeclined(true),
    onError: (error) => toast.error("Couldn't decline the invite", { description: error.message }),
  });

  const switchAccount = useMutation({
    mutationFn: () => unwrap(authClient.signOut()),
    onSettled: () => {
      queryClient.clear();
      void navigate({ to: "/sign-in", search: { redirect: here } });
    },
  });

  const preview = "preview" in view ? view.preview : null;
  const workspaceName = preview?.workspace?.name ?? null;
  const inviter = preview?.invitedBy ?? null;

  if (view.kind === "loading" || view.kind === "member") {
    return (
      <InviteLayout workspaceName={null} inviter={null} title="" subtitle={null}>
        <div className="flex justify-center py-10">
          <Spinner variant="current" className="text-muted-foreground" aria-label="Loading the invite" />
        </div>
      </InviteLayout>
    );
  }

  const title = workspaceName ? `Join ${workspaceName}` : "Join your team";
  const subtitle = inviter ? (
    <>
      <span className="font-medium text-foreground">{inviter.name}</span> invited you to work with the team and its agents.
    </>
  ) : null;
  const signedInAs =
    view.kind === "not_for_you" || view.kind === "ready" ? (
      <>
        Signed in as <span className="font-medium text-foreground">{view.email}</span> ·{" "}
        <button
          type="button"
          onClick={() => switchAccount.mutate()}
          className="font-medium text-link hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Use another account
        </button>
      </>
    ) : null;

  return (
    <InviteLayout workspaceName={workspaceName} inviter={inviter} title={title} subtitle={subtitle} footer={signedInAs}>
      {declined ? (
        <InviteCard>
          <p className="text-sm text-muted-foreground">You declined the invite{workspaceName ? ` to ${workspaceName}` : ""}.</p>
          <Link to="/" search={{}} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}>
            Go to Otterflo
          </Link>
        </InviteCard>
      ) : view.kind === "signed_out" ? (
        <InviteCard>
          <p className="text-sm text-muted-foreground">
            {view.preview.emailHint ? (
              <>
                This invite is for <span className="font-medium text-foreground">{maskEmail(view.preview.emailHint)}</span>. Sign in
                or create an account with that address.
              </>
            ) : (
              "Sign in or create an account to see your invite."
            )}
          </p>
          <Link
            to="/sign-in"
            search={{ redirect: here }}
            className={cn(buttonVariants({ size: "lg" }), "w-full")}
          >
            Sign in
          </Link>
          <Link
            to="/sign-up"
            search={{ redirect: here }}
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
          >
            Create an account
          </Link>
        </InviteCard>
      ) : view.kind === "not_for_you" ? (
        <InviteCard>
          <p className="text-sm">
            This invite is for{" "}
            {view.preview.emailHint ? (
              <span className="font-medium">{maskEmail(view.preview.emailHint)}</span>
            ) : (
              "another email address"
            )}
            .
          </p>
          <p className="text-xs text-muted-foreground">Sign in with that address to accept it.</p>
        </InviteCard>
      ) : view.kind === "problem" ? (
        <InviteCard>
          <p className="text-sm">{view.problem.message}</p>
          <Button variant="outline" size="lg" className="w-full" loading={invite.isFetching} onClick={() => void invite.refetch()}>
            Try again
          </Button>
        </InviteCard>
      ) : view.kind === "unavailable" ? (
        <InviteCard>
          <p className="text-sm">{unavailableText(view.status, inviter?.name ?? null)}</p>
          <Link to="/" search={{}} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}>
            Go to Otterflo
          </Link>
        </InviteCard>
      ) : (
        <ReadyCard
          preview={view.preview}
          accepting={accept.isPending}
          declining={decline.isPending}
          onAccept={() => accept.mutate()}
          onDecline={() => decline.mutate()}
        />
      )}
    </InviteLayout>
  );
}

/** The invite: role, teams, people and agents (those the preview gives), then Accept and join. */
export function ReadyCard({
  preview,
  accepting,
  declining,
  onAccept,
  onDecline,
}: {
  preview: InvitePreview;
  accepting: boolean;
  declining: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const expiry = inviteExpiry(preview.expiresAt);
  const role = preview.role ? preview.role.charAt(0).toUpperCase() + preview.role.slice(1) : null;
  return (
    <ShortcutScope page className="w-full">
      <InviteCard>
        <dl className="flex flex-col gap-0.5">
          {role ? <InviteRow label="Role">{role}</InviteRow> : null}
          {preview.teams && preview.teams.length > 0 ? (
            <InviteRow label="Teams">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {preview.teams.map((team) => (
                  <span key={team.id} className="flex h-[22px] items-center gap-1.5 rounded-sm bg-muted pr-2 pl-1 text-xs font-medium">
                    <TeamFolderSquare team={team} size={16} />
                    {team.name}
                  </span>
                ))}
              </span>
            </InviteRow>
          ) : null}
          {preview.people && preview.people.count > 0 ? (
            <InviteRow label="People">
              <span className="flex items-center gap-2 font-normal">
                <span className="flex -space-x-1.5">
                  {preview.people.sample.slice(0, 4).map((person, index) => (
                    <span key={index} className="rounded-full bg-background p-0.5">
                      <PersonAvatar name={person.name} image={person.image} size={20} />
                    </span>
                  ))}
                </span>
                {peopleLabel(preview.people.count)}
              </span>
            </InviteRow>
          ) : null}
          {preview.agents && preview.agents.count > 0 ? (
            <InviteRow label="Agents">
              <span className="flex items-center gap-2 font-normal">
                <span className="flex items-center gap-1">
                  {preview.agents.sample.slice(0, 4).map((agent) => (
                    <AgentLogo key={agent.id} agent={agent} size={18} builtInMark="wand" />
                  ))}
                </span>
                {preview.agents.count === 1 ? "1 agent" : `${preview.agents.count} agents`}
              </span>
            </InviteRow>
          ) : null}
        </dl>
        <Button size="lg" shortcut="mod+enter" loading={accepting} disabled={declining} onClick={onAccept} className="mt-1 w-full">
          Accept and join
        </Button>
        <div className="flex h-7 items-center justify-between">
          {expiry ? (
            <span className="flex items-center gap-[5px] text-xs text-muted-foreground">
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              {expiry}
            </span>
          ) : (
            <span />
          )}
          <Button variant="ghost" shortcut="mod+backspace" loading={declining} disabled={accepting} onClick={onDecline}>
            Decline
          </Button>
        </div>
      </InviteCard>
    </ShortcutScope>
  );
}

function InviteRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[30px] items-center gap-3">
      <dt className="w-[72px] shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium">{children}</dd>
    </div>
  );
}

function InviteCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-full flex-col gap-3.5 rounded-xl border border-foreground/10 bg-background p-5">{children}</div>
  );
}

/**
 * W25's frame, like sign-in (W01): centred on white, 380 wide. The workspace's square with the
 * inviter's circle on its corner, then a 22px heading and one line about who invited you.
 */
function InviteLayout({
  workspaceName,
  inviter,
  title,
  subtitle,
  footer,
  children,
}: {
  workspaceName: string | null;
  inviter: { name: string; image?: string | null } | null;
  title: string;
  subtitle: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main
      className="flex min-h-svh flex-col items-center bg-background px-4 pb-16"
      style={{ paddingTop: "clamp(32px, 19.6vh, 176px)" }}
    >
      <div className="flex w-full max-w-[380px] flex-col items-center">
        {workspaceName ? (
          <div className="relative h-[52px] w-[62px] shrink-0">
            <span
              aria-hidden
              className="absolute top-0 left-0 flex size-12 items-center justify-center rounded-xl text-2xl leading-7 font-bold text-white"
              style={{ backgroundImage: teamGradient("indigo").gradient }}
            >
              {workspaceName.trim().charAt(0).toUpperCase() || "?"}
            </span>
            {inviter ? (
              <span className="absolute top-[26px] left-[34px] rounded-full bg-background p-0.5">
                <PersonAvatar name={inviter.name} image={inviter.image} size={24} />
              </span>
            ) : null}
          </div>
        ) : (
          <OtterMark size={40} title="Otterflo" />
        )}
        {title ? (
          <div className="flex flex-col items-center gap-1.5 pt-[18px] pb-6 text-center">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">{title}</h1>
            {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
        ) : null}
        {children}
        {footer ? <div className="pt-5 text-center text-xs text-muted-foreground">{footer}</div> : null}
      </div>
    </main>
  );
}
