import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Clock01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_BUTTON, SHEET_PADDING, SheetHead, useUseAnotherAccount } from "@/features/auth/guest-frame";
import { NameStep } from "@/features/onboarding/name-step";
import { AgentLogo } from "@/lib/agents";
import { api } from "@/lib/api";
import { openWorkspace as openWorkspaceAt } from "@/features/workspaces/open-workspace";
import { meQuery, queryKeys } from "@/lib/api/queries";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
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
    const message = failureText(error, "Couldn't load the invite.");
    return { preview: null, problem: { kind: "failed", message } };
  }
}

/** /invite/:invitationId: join a workspace from an emailed invite. */
export function InvitePage() {
  const { invitationId } = useParams({ strict: false }) as { invitationId: string };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery({ ...meQuery(), retry: false });
  const signedOut = isApiError(me.error, "unauthorized");
  const meKnown = me.data ?? (signedOut ? null : undefined);
  const meFailed = me.isError && !signedOut;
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
    problem: meFailed ? { kind: "failed", message: failureText(me.error, "Couldn't load the invite.") } : (invite.data?.problem ?? null),
  });

  const [declined, setDeclined] = useState(false);
  const here = `/invite/${invitationId}`;

  const openWorkspace = useMutation({
    mutationFn: (workspaceId: string) => openWorkspaceAt(queryClient, navigate, workspaceId),
  });

  // Already in the workspace: go straight to it.
  useEffect(() => {
    if (view.kind === "member" && openWorkspace.isIdle) openWorkspace.mutate(view.workspaceId);
  }, [view, openWorkspace]);

  const accept = useMutation({
    mutationFn: async () => {
      await unwrap(authClient.organization.acceptInvitation({ invitationId }));
      return invite.data?.preview?.workspace?.id ?? null;
    },
    onSuccess: async (workspaceId) => {
      if (workspaceId) await openWorkspaceAt(queryClient, navigate, workspaceId);
      else {
        await queryClient.invalidateQueries({ queryKey: queryKeys.me });
        void navigate({ to: "/", search: {} });
      }
    },
    onError: (error) => toast.error("Couldn't join", { description: error.message }),
  });

  const decline = useMutation({
    mutationFn: () => unwrap(authClient.organization.rejectInvitation({ invitationId })),
    onSuccess: () => setDeclined(true),
    onError: (error) => toast.error("Couldn't decline the invite", { description: error.message }),
  });

  const switchAccount = useUseAnotherAccount();

  const preview = "preview" in view ? view.preview : null;
  const workspaceName = preview?.workspace?.name ?? null;
  const inviter = preview?.invitedBy ?? null;

  if (view.kind === "loading" || view.kind === "member") return <GuestFrame busy />;

  // Signed in with a code from an email: teammates would see an address where a name should be.
  if (view.kind === "ready" && me.data && !me.data.user.name.trim()) return <NameStep email={me.data.user.email} />;

  const title = workspaceName ? `Join ${workspaceName}` : "Join your team";
  const subtitle = inviter ? (
    <>
      <span className="font-medium text-foreground">{inviter.name}</span> invited you
    </>
  ) : null;
  const signedInAs =
    view.kind === "not_for_you" || view.kind === "ready" ? (
      <>
        Signed in as <span className="font-medium text-foreground">{view.email}</span> ·{" "}
        <button
          type="button"
          onClick={switchAccount}
          className="font-medium text-link hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Use another account
        </button>
      </>
    ) : null;

  return (
    <InviteLayout workspaceName={workspaceName} title={title} subtitle={subtitle} footer={signedInAs}>
      {declined ? (
        <InviteCard>
          <p className="text-sm text-muted-foreground">You declined the invite{workspaceName ? ` to ${workspaceName}` : ""}.</p>
          <Link to="/" search={{}} className={cn(buttonVariants({ variant: "outline", size: "page" }), SHEET_BUTTON)}>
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
            className={cn(buttonVariants({ size: "page" }), SHEET_BUTTON)}
          >
            Sign in
          </Link>
          <Link
            to="/sign-up"
            search={{ redirect: here }}
            className={cn(buttonVariants({ variant: "outline", size: "page" }), SHEET_BUTTON)}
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
          <Button variant="outline" size="page" className={SHEET_BUTTON} loading={invite.isFetching} onClick={() => void (meFailed ? me : invite).refetch()}>
            Try again
          </Button>
        </InviteCard>
      ) : view.kind === "unavailable" ? (
        <InviteCard>
          <p className="text-sm">{unavailableText(view.status, inviter?.name ?? null)}</p>
          <Link to="/" search={{}} className={cn(buttonVariants({ variant: "outline", size: "page" }), SHEET_BUTTON)}>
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
        <dl className="flex flex-col gap-1 border-y border-border py-3.5">
          {preview.teams && preview.teams.length > 0 ? (
            <InviteRow label={preview.teams.length === 1 ? "Team" : "Teams"}>
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {preview.teams.map((team) => (
                  <span key={team.id} title={team.name} className="flex h-[22px] max-w-full items-center gap-1.5 rounded-sm bg-muted pr-2 pl-1 text-xs font-medium">
                    <TeamFolderSquare team={team} size={16} />
                    <span className="truncate">{team.name}</span>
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
                    <AgentLogo key={agent.id} agent={agent} size={18} />
                  ))}
                </span>
                {preview.agents.count === 1 ? "1 agent" : `${preview.agents.count} agents`}
              </span>
            </InviteRow>
          ) : null}
          {role ? <InviteRow label="Role">{role}</InviteRow> : null}
        </dl>
        <Button size="page" shortcut="mod+enter" loading={accepting} disabled={declining} onClick={onAccept} className={SHEET_BUTTON}>
          Accept and join
        </Button>
        <div className="-mt-1.5 -mb-2 flex min-h-7 items-center justify-between">
          {expiry ? (
            <span className="text-xs text-muted-foreground">{expiry}</span>
          ) : (
            <span />
          )}
          <Button variant="ghost" shortcut="mod+backspace" className="-mr-2.5 max-sm:h-11" loading={declining} disabled={accepting} onClick={onDecline}>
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
    <div className={cn(SHEET, SHEET_PADDING, "gap-[18px]")}>
      <SheetHead />
      {children}
    </div>
  );
}

/** Over the title the workspace's square; under it, who invited you. */
function InviteLayout({
  workspaceName,
  title,
  subtitle,
  footer,
  children,
}: {
  workspaceName: string | null;
  title: string;
  subtitle: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <GuestFrame
      mark={workspaceName ? <WorkspaceAvatar name={workspaceName} size={32} className="size-12 rounded-[12px] text-[22px] leading-7 font-bold" /> : undefined}
      title={title}
      line={subtitle}
      footer={footer}
    >
      {children}
    </GuestFrame>
  );
}
