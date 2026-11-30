import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { CheckmarkCircle02Icon, GlobeIcon, HugeiconsIcon, Mail01Icon, SearchRemoveIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { workspaceUrlPrefix } from "@/lib/links";
import { workspaceKeys, workspacesApi, type JoinRequest } from "./api";
import type { WorkspaceGate } from "./gate";
import { OutsideLayout, useUseAnotherAccount } from "./outside-layout";
import { usePageTitle } from "./tab-identity";

/*
 * W89 and W89c: a link to a workspace the person isn't in, or to an address no workspace has.
 * Only the address shows: a non-member never sees the workspace's name, logo or people
 * (contracts/web-addresses.md, "Redirects").
 */

export function WorkspaceAddressPage({ gate }: { gate: Exclude<WorkspaceGate, { kind: "member" }> }) {
  const address = gate.kind === "outsider" ? gate.address.currentSlug : gate.slug;
  usePageTitle(gate.kind === "outsider" ? "Ask to join · Otterflo" : "No workspace here · Otterflo");
  return (
    <OutsideLayout>
      <ShortcutScope page className="w-full max-w-[420px]">
        {gate.kind === "outsider" ? (
          <AskToJoinCard slug={address} initial={gate.address.joinRequest} />
        ) : (
          <NoWorkspaceCard slug={address} />
        )}
      </ShortcutScope>
    </OutsideLayout>
  );
}

function Card({ icon, dashed, children }: { icon: IconSvgElement; dashed?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-border bg-background px-7 pt-8 pb-6 text-center shadow-xs">
      <span
        className={cn(
          "mb-5 flex size-[52px] items-center justify-center rounded-xl bg-muted text-muted-foreground",
          dashed ? "border border-dashed border-foreground/25" : "border border-border",
        )}
      >
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-[22px]" />
      </span>
      {children}
    </div>
  );
}

/** "Go to your workspaces": the picker (W90). */
function GoToWorkspaces() {
  return (
    <Link to="/workspaces" search={{}} className="text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
      Go to your workspaces
    </Link>
  );
}

/** W89c (a), and W89 without anything shared: the address, then Ask to join. */
function AskToJoinCard({ slug, initial }: { slug: string; initial: JoinRequest | null }) {
  const queryClient = useQueryClient();
  const anotherAccount = useUseAnotherAccount();
  const [request, setRequest] = useState<JoinRequest | null>(initial);
  const [refusal, setRefusal] = useState<string | null>(null);
  const ask = useMutation({
    mutationFn: () => workspacesApi.askToJoin(slug),
    onSuccess: (sent) => {
      setRequest(sent);
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.address(slug) });
    },
    onError: (error) => {
      if (isApiError(error, "conflict") || isApiError(error, "rate_limited")) setRefusal(error.message);
      else toast.error("Couldn't send your request", { description: error.message });
    },
  });
  const pending = request?.status === "pending";
  const denied = request?.status === "denied";
  return (
    <Card icon={GlobeIcon}>
      <h1 className="text-[17px] leading-6 font-semibold break-all">
        {workspaceUrlPrefix()}
        {slug}
      </h1>
      <p className="pt-2.5 pb-6 text-sm text-muted-foreground">
        {pending
          ? "Your request to join is with the workspace's owners and admins."
          : denied
            ? "Your request to join was declined. Ask someone in the workspace to invite you."
            : "You're not a member of this workspace."}
      </p>
      <div className="flex w-full flex-col items-center gap-2.5">
        {pending ? (
          <p className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-muted text-sm font-medium" role="status">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-4 text-success" />
            Request sent
          </p>
        ) : (
          <Button size="lg" className="w-full" shortcut="mod+enter" loading={ask.isPending} disabled={Boolean(refusal)} onClick={() => ask.mutate()}>
            Ask to join
          </Button>
        )}
        {refusal ? <p className="text-xs text-destructive">{refusal}</p> : null}
        <Button variant="outline" size="lg" className="w-full" onClick={anotherAccount}>
          Use another account
        </Button>
        <div className="pt-1.5">
          <GoToWorkspaces />
        </div>
      </div>
      <p className="flex items-center gap-1.5 pt-6 text-xs text-muted-foreground">
        <HugeiconsIcon icon={Mail01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        {pending ? "You'll get an email when they let you in" : "The request goes to the workspace's owners and admins"}
      </p>
    </Card>
  );
}

/** W89c (b): nobody has, or had, this address. */
function NoWorkspaceCard({ slug }: { slug: string }) {
  const anotherAccount = useUseAnotherAccount();
  return (
    <Card icon={SearchRemoveIcon} dashed>
      <h1 className="text-xl leading-7 font-semibold tracking-[-0.01em]">No workspace here</h1>
      <p className="pt-1 text-sm break-all text-muted-foreground">
        {workspaceUrlPrefix()}
        {slug}
      </p>
      <p className="pt-4 pb-6 text-sm text-muted-foreground">Check the address for a typo.</p>
      <div className="flex w-full flex-col gap-2.5">
        <GoToWorkspacesButton />
        <Button variant="outline" size="lg" className="w-full" onClick={anotherAccount}>
          Use another account
        </Button>
      </div>
    </Card>
  );
}

/** The primary "Go to your workspaces", with ⌘↵. */
function GoToWorkspacesButton() {
  const navigate = useNavigate();
  return (
    <Button size="lg" className="w-full" shortcut="mod+enter" onClick={() => void navigate({ to: "/workspaces", search: {} })}>
      Go to your workspaces
    </Button>
  );
}
