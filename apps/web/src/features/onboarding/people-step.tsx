import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { FieldError } from "@otterflo/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { ArrowRight02Icon, Building03Icon, Cancel01Icon, Folder01Icon, HugeiconsIcon, UserCheck01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery, useInvite } from "@/lib/api/queries";
import type { InvitationRole } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import { addEmails } from "./workspace-form";
import { onboardingApi, peopleQuery, useStateMutation } from "./api";
import { BrandAvatar } from "./brand";
import { apiUrl } from "./company";
import { BackButton, HeadingChip, StepFooter, StepHeading } from "./frame";
import { initialPicks, invitations, inviteLabel, setPick, type ColleaguePick } from "./people";
import type { OnboardingState } from "./types";

const ROLES: Record<InvitationRole, string> = { member: "Member", admin: "Admin" };
const GENERAL = "general";

/**
 * W58, "Bring your team": domain join, colleagues already on Otterflo with the same verified
 * domain (nobody is found on the company's pages), and invites to any address.
 */
export function PeopleStep({
  state,
  onDraftChange,
  onBack,
}: {
  state: OnboardingState;
  onBack: (() => void) | null;
  onDraftChange: (draft: { names: string[]; domainJoin: boolean } | null) => void;
}) {
  const people = useQuery(peopleQuery(state.workspaceId));
  const teams = useQuery(teamsQuery(state.workspaceId));
  const invite = useInvite();
  const done = useStateMutation((status: "done" | "skipped") => onboardingApi.setStep(state.workspaceId, "people", status));
  const [picks, setPicks] = useState<ColleaguePick[] | null>(null);
  const [domainJoin, setDomainJoin] = useState<boolean | null>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<InvitationRole>("member");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const colleagues = people.data?.suggested ?? [];
  if (picks === null && people.data) setPicks(initialPicks(people.data.suggested));
  const join = people.data?.domainJoin;
  // On by default where it can be turned on (W58); nothing changes until the person continues.
  const joinOn = domainJoin ?? (join ? join.enabled || join.available : false);
  const domain = people.data?.domain ?? null;
  const extraTeams = (teams.data ?? []).filter((team) => !team.isGeneral);
  const list = invitations(colleagues, picks ?? [], emails, role);

  useEffect(() => {
    const names = [
      ...(picks ?? []).filter((pick) => pick.checked).map((pick) => colleagues.find((item) => item.userId === pick.userId)?.name ?? ""),
      ...emails,
    ];
    onDraftChange({ names, domainJoin: joinOn });
  }, [picks, emails, joinOn, colleagues, onDraftChange]);

  function addTyped(value = typed): string[] {
    const result = addEmails(emails, value);
    setEmails(result.emails);
    setTyped(result.rejected.join(" "));
    setProblem(result.rejected.length ? `“${result.rejected[0]}” isn't an email address.` : null);
    return result.emails;
  }

  async function submit() {
    const typedEmails = typed.trim() ? addTyped() : emails;
    const calls = invitations(colleagues, picks ?? [], typedEmails, role);
    setBusy(true);
    try {
      if (calls.length > 0) {
        const results = await invite.mutateAsync({ workspaceId: state.workspaceId, invitations: calls });
        const failed = calls.filter((_, index) => results[index]?.status === "rejected");
        if (failed.length > 0) {
          toast.warning(failed.length === 1 ? `Couldn't invite ${failed[0]!.email}` : `Couldn't invite ${failed.length} people`, {
            description: "Invite them from Settings, under Members.",
          });
        }
      }
      if (join && join.domain && joinOn !== join.enabled && (join.available || join.enabled)) {
        await onboardingApi.setDomainJoin(state.workspaceId, joinOn);
      }
      await done.mutateAsync("done");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <StepHeading
        title="Bring your team"
        subtitle={domain ? `People at ${domain}. Each joins the team you pick.` : "Invite people by email. Each joins General."}
        chip={domain ? <HeadingChip icon={Building03Icon}>@{domain}</HeadingChip> : null}
      />

      {join?.domain ? (
        <div className="flex items-center gap-3.5 rounded-xl border border-border px-3.5 py-3">
          <div aria-hidden className="flex shrink-0 items-center gap-1.5 max-sm:hidden">
            <span className="flex h-6 items-center rounded-sm border border-border bg-muted px-1.75 text-xs font-medium">@{join.domain}</span>
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} className="size-3.5 text-muted-foreground" />
            <BrandAvatar name={state.company.shortName} accent={state.company.colors[0]} logoUrl={state.company.logo ? apiUrl(state.company.logo.url) : null} size={22} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">Anyone with a verified @{join.domain} email can join</span>
            <span className="text-xs text-muted-foreground">{join.available || join.enabled ? "As Member, in General. You pick their team folders later." : (join.reason ?? "Not available for this address.")}</span>
          </div>
          <Switch checked={joinOn} disabled={!join.available && !join.enabled} onCheckedChange={setDomainJoin} aria-label={`Let anyone with a verified @${join.domain} email join`} />
        </div>
      ) : null}

      {colleagues.length > 0 && picks ? (
        <div className="flex flex-col overflow-hidden rounded-xl border border-border" role="table" aria-label="Suggested colleagues">
          <div role="row" className="flex h-7.5 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-3.5 text-xs">
            <span role="columnheader" className="font-medium">
              Suggested
            </span>
            <span className="text-muted-foreground">
              {colleagues.length} at {domain}
            </span>
            <span className="flex-1" />
            <span role="columnheader" className="w-37.5 shrink-0 text-muted-foreground">
              Team
            </span>
          </div>
          {colleagues.map((colleague, index) => {
            const pick = picks.find((item) => item.userId === colleague.userId)!;
            return (
              <div role="row" key={colleague.userId} className={cn("flex h-11.5 shrink-0 items-center gap-3 px-3.5", index < colleagues.length - 1 && "border-b border-border")}>
                <Checkbox checked={pick.checked} onCheckedChange={(checked) => setPicks(setPick(picks, colleague.userId, { checked }))} aria-label={`Invite ${colleague.name}`} />
                <span aria-hidden className="flex size-6.5 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-[10px] leading-3 font-semibold">
                  {initials(colleague.name || colleague.email)}
                </span>
                <div role="cell" className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate text-sm font-medium", !pick.checked && "text-muted-foreground")}>{colleague.name || colleague.email}</span>
                  {colleague.name ? <span className="truncate text-xs text-muted-foreground">{colleague.email}</span> : null}
                </div>
                <span className="flex h-5 shrink-0 items-center gap-1.25 rounded-sm bg-tint px-1.75 text-2xs font-medium text-tint-foreground max-sm:hidden">
                  <HugeiconsIcon icon={UserCheck01Icon} strokeWidth={2} aria-hidden className="size-[11px]" />
                  Already on Otterflo
                </span>
                <Select
                  value={pick.teamId ?? GENERAL}
                  items={{ [GENERAL]: "General", ...Object.fromEntries(extraTeams.map((team) => [team.id, team.name])) }}
                  onValueChange={(value) => setPicks(setPick(picks, colleague.userId, { teamId: value === GENERAL ? null : String(value) }))}
                  disabled={!pick.checked}
                >
                  <SelectTrigger aria-label={`${colleague.name}'s team`} className="w-37.5 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={GENERAL}>
                      <TeamSquare color="saffron" icon={teamIconFor({ isGeneral: true })} size={14} />
                      General
                    </SelectItem>
                    {extraTeams.map((team) => (
                      <SelectItem key={team.id} value={team.id}>
                        <TeamSquare color={team.color} icon={teamIconFor(team)} size={14} />
                        {team.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="invite-emails" className="text-sm font-semibold">
            Invite by email
          </label>
          <span className="text-xs text-muted-foreground">Any domain</span>
        </div>
        <div className="flex items-start gap-2">
          <div
            onClick={() => input.current?.focus()}
            className={cn(
              "flex min-h-8.5 min-w-0 flex-1 cursor-text flex-wrap items-center gap-1.25 rounded-lg border border-input bg-field p-1.25 transition-colors has-[input:focus-visible]:border-border-focus",
              problem && "border-destructive",
            )}
          >
            {emails.map((email) => (
              <span key={email} className="flex h-5.5 items-center gap-1.25 rounded-sm border border-border bg-muted pr-1.25 pl-0.75 text-xs">
                <span aria-hidden className="flex size-4 items-center justify-center rounded-full border border-border bg-background text-[9px] leading-2.5 font-semibold">
                  {email.charAt(0).toUpperCase()}
                </span>
                {email}
                <button
                  type="button"
                  aria-label={`Remove ${email}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setEmails(emails.filter((item) => item !== email));
                  }}
                  className="flex items-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
                >
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                </button>
              </span>
            ))}
            <input
              ref={input}
              id="invite-emails"
              type="email"
              multiple
              autoComplete="off"
              placeholder={emails.length === 0 ? "Add emails" : undefined}
              value={typed}
              onChange={(event) => {
                const value = event.target.value;
                if (/[\s,;]$/.test(value)) addTyped(value);
                else setTyped(value);
              }}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text");
                if (!/[\s,;]/.test(pasted.trim())) return;
                event.preventDefault();
                addTyped(`${typed} ${pasted}`);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && typed.trim()) {
                  event.preventDefault();
                  addTyped();
                } else if (event.key === "Backspace" && !typed && emails.length > 0) {
                  setEmails(emails.slice(0, -1));
                }
              }}
              onBlur={() => {
                if (typed.trim()) addTyped();
              }}
              className="h-5.5 min-w-40 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Select value={role} onValueChange={(value) => setRole(value as InvitationRole)} items={ROLES}>
            <SelectTrigger aria-label="Invite as" size="lg" className="h-8.5 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="member">Member</SelectItem>
              <SelectItem value="admin">Admin</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {problem ? <FieldError>{problem}</FieldError> : null}
      </div>

      {done.error ? <p className="text-xs text-destructive">{done.error.message}</p> : null}

      <StepFooter
        icon={Folder01Icon}
        note={
          <>
            Change later in <span className="font-medium text-link">Settings / Members</span>
          </>
        }
      >
        {onBack ? <BackButton onClick={onBack} disabled={busy || done.isPending} /> : null}
        <Button variant="ghost" size="lg" shortcut="escape" disabled={busy} loading={done.isPending && !busy} onClick={() => done.mutate("skipped")}>
          Skip
        </Button>
        <Button size="lg" shortcut="mod+enter" loading={busy} onClick={() => void submit()}>
          {inviteLabel(list.length)}
        </Button>
      </StepFooter>
    </>
  );
}
