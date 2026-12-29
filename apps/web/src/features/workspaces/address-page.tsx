import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { CheckmarkCircle02Icon, HugeiconsIcon, Mail01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_BUTTON, SHEET_FIELD, SHEET_PADDING, useUseAnotherAccount } from "@/features/auth/guest-frame";
import { MissingPicture } from "@/features/empty/pictures";
import { resumeQuery } from "@/features/onboarding/api";
import { useJoin } from "@/features/onboarding/join-banner";
import { nameProblem, saveName } from "@/features/onboarding/name-step";
import type { JoinableWorkspace } from "@/features/onboarding/types";
import { meQuery } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { workspaceUrlPrefix } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { workspaceKeys, workspacesApi, type JoinRequest } from "./api";
import type { WorkspaceGate } from "./gate";
import { usePageTitle } from "./tab-identity";

/*
 * A link to a workspace the person isn't in, or to an address no workspace has. Only the address shows:
 * a non-member never sees the workspace's name, logo or people (contracts/web-addresses.md, "Redirects").
 */

export function WorkspaceAddressPage({ gate }: { gate: Exclude<WorkspaceGate, { kind: "member" }> }) {
  const address = gate.kind === "outsider" ? gate.address.currentSlug : gate.slug;
  usePageTitle(gate.kind === "outsider" ? "Ask to join · Otterflo" : "No workspace here · Otterflo");
  const me = useQuery({ ...meQuery(), retry: false });
  // Whether their work address lets them in, which an address says to nobody.
  const setup = useQuery({ ...resumeQuery(), enabled: gate.kind === "outsider", retry: false });
  if (!me.data || (gate.kind === "outsider" && setup.isPending)) return <GuestFrame width={440} account busy />;
  const open = setup.data?.joinable?.workspaces.find(({ slug }) => slug === address) ?? null;
  return (
    <GuestFrame
      width={440}
      account
      footer={
        <>
          Signed in as <span className="font-medium text-foreground">{me.data.user.email}</span>
        </>
      }
    >
      <ShortcutScope page className="w-full">
        {gate.kind === "outsider" ? (
          <OutsiderCard me={me.data} slug={address} request={gate.address.joinRequest} open={open} domain={setup.data?.joinable?.domain ?? null} />
        ) : (
          <NoWorkspaceCard me={me.data} slug={address} />
        )}
      </ShortcutScope>
    </GuestFrame>
  );
}

function Card({ picture, className, children }: { picture: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn(SHEET, SHEET_PADDING, "items-center text-center", className)}>
      <div aria-hidden className="mb-5">
        {picture}
      </div>
      {children}
    </div>
  );
}

/** Where else to go: the page to choose one of their workspaces, or a new one for whoever has none. */
const elsewhere = (me: Me) =>
  me.workspaces.length > 0 ? { label: "Go to your workspaces", to: "/workspaces" } : { label: "Make a workspace of your own", to: "/onboarding" };

/**
 * Somebody who isn't in the workspace: they ask to join, or join at once when their work address lets
 * them in (`open`). Whoever has no name yet gives one here, because that is what the others see.
 */
function OutsiderCard({ me, slug, request, open, domain }: { me: Me; slug: string; request: JoinRequest | null; open: JoinableWorkspace | null; domain: string | null }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const join = useJoin();
  const anotherAccount = useUseAnotherAccount();
  const [sent, setSent] = useState<JoinRequest | null>(request);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Known when the page opens: the field stays where it is while the name is on its way.
  const [asksName] = useState(!me.user.name.trim());
  const [name, setName] = useState("");
  const [nameIssue, setNameIssue] = useState<string | null>(null);

  const goOn = useMutation({
    mutationFn: async () => {
      if (asksName) await saveName(queryClient, name);
      if (!open) return workspacesApi.askToJoin(slug);
      await join(open.id);
      return null;
    },
    onSuccess: async (asked) => {
      if (asked) {
        setSent(asked);
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.address(slug) });
      } else {
        // The address they came with opens now, whatever page of the workspace it is.
        await queryClient.fetchQuery({ ...meQuery(), staleTime: 0 });
        await router.invalidate();
      }
    },
    onError: (error) => {
      if (isApiError(error, "conflict") || isApiError(error, "rate_limited")) setRefusal(error.message);
      else toast.error(open ? "Couldn't join" : "Couldn't send your request", { description: failureText(error, "Try again in a moment.") });
    },
  });
  const pending = sent?.status === "pending" && !open;
  const denied = sent?.status === "denied" && !open;
  const other = elsewhere(me);

  function submit(event: FormEvent) {
    event.preventDefault();
    const issue = asksName ? nameProblem(name) : null;
    setNameIssue(issue);
    if (!issue && !goOn.isPending) goOn.mutate();
  }

  return (
    <Card
      picture={
        open ? (
          <WorkspaceAvatar name={open.name} size={32} className="size-[52px] rounded-[14px] text-[22px] leading-7" />
        ) : (
          <span className="flex size-[52px] items-center justify-center rounded-[14px] bg-muted">
            <ColorIcon name="globe" size={28} />
          </span>
        )
      }
    >
      {open ? (
        <h1 className="text-[17px] leading-6 font-semibold [overflow-wrap:anywhere]">Join {open.name}</h1>
      ) : (
        <h1 className="text-[17px] leading-6 font-semibold break-all">
          {workspaceUrlPrefix()}
          {slug}
        </h1>
      )}
      <p className="pt-2.5 pb-6 text-sm text-balance text-muted-foreground">
        {open
          ? `Anyone with an @${domain} address can join.`
          : pending
            ? "Your request to join is with the workspace's owners and admins."
            : denied
              ? "Your request to join was declined. Ask someone in the workspace to invite you."
              : "You're not a member of this workspace."}
      </p>
      <form noValidate onSubmit={submit} className="flex w-full flex-col items-center gap-2.5">
        {asksName && !pending ? (
          <Field className="gap-1.5 pb-1.5 text-left" data-invalid={nameIssue ? true : undefined}>
            <FieldLabel htmlFor="address-name">Your name</FieldLabel>
            <Input
              id="address-name"
              className={SHEET_FIELD}
              autoFocus
              autoComplete="name"
              maxLength={100}
              placeholder="Alex Morgan"
              value={name}
              aria-invalid={nameIssue ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setNameIssue(null);
              }}
            />
            <FieldError>{nameIssue}</FieldError>
          </Field>
        ) : null}
        {pending ? (
          <p className={cn(SHEET_BUTTON, "flex items-center justify-center gap-1.5 rounded-[9px] bg-muted text-sm font-medium")} role="status">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-4 text-success" />
            Request sent
          </p>
        ) : (
          <Button type="submit" size="page" className={SHEET_BUTTON} shortcut="mod+enter" loading={goOn.isPending} disabled={Boolean(refusal)}>
            {open ? "Join" : "Ask to join"}
          </Button>
        )}
        {refusal ? <p className="text-xs text-destructive">{refusal}</p> : null}
        <Button type="button" variant="outline" size="page" className={SHEET_BUTTON} onClick={anotherAccount}>
          Use another account
        </Button>
        <Link to={other.to} search={{}} className="mt-1.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          {other.label}
        </Link>
      </form>
      {open ? null : (
        <p className="flex items-center gap-1.5 pt-6 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Mail01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          {pending ? "You'll get an email when they let you in" : "The request goes to the workspace's owners and admins"}
        </p>
      )}
    </Card>
  );
}

/** Nobody has, or had, this address. */
function NoWorkspaceCard({ me, slug }: { me: Me; slug: string }) {
  const navigate = useNavigate();
  const anotherAccount = useUseAnotherAccount();
  const other = elsewhere(me);
  return (
    <Card picture={<MissingPicture />} className="[&_svg]:mb-0">
      <h1 className="text-xl leading-7 font-semibold tracking-[-0.01em]">No workspace here</h1>
      <p className="pt-1 text-sm break-all text-muted-foreground">
        {workspaceUrlPrefix()}
        {slug}
      </p>
      <p className="pt-4 pb-6 text-sm text-muted-foreground">Check the address for a typo.</p>
      <div className="flex w-full flex-col gap-2.5">
        <Button size="page" className={SHEET_BUTTON} shortcut="mod+enter" onClick={() => void navigate({ to: other.to, search: {} })}>
          {other.label}
        </Button>
        <Button variant="outline" size="page" className={SHEET_BUTTON} onClick={anotherAccount}>
          Use another account
        </Button>
      </div>
    </Card>
  );
}
