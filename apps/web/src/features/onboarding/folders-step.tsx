import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { lightDark } from "@otterflo/ui/lib/color-pair";
import { HugeiconsIcon, Link01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_PADDING, SheetHead, type GuestFrameProps } from "@/features/auth/guest-frame";
import { invitationsQuery } from "@/features/settings/api";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { api } from "@/lib/api";
import { queryKeys, teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { at, urlIn } from "@/lib/links";
import { capabilitiesQuery, onboardingApi, onboardingKeys, peopleQuery, storeState, suggestedTeamsQuery } from "./api";
import { ACCENT_CHOICES, lostOnPage, textOn } from "./brand";
import { BUSINESS_TYPES } from "./business-types";
import { EMPTY_FOLDERS, useDraft } from "./draft";
import { finishSetup, type SetupCalls, type SetupPlan, type SetupResult } from "./finish-setup";
import { AddFolderRow, FolderMenu, FolderRow, FoldersWaiting, GeneralRow, Hint, MANY_ROWS, People, PersonField, PersonRow, ROWS, type PersonFolder } from "./folders-sheet";
import { oneTabAtATime } from "./one-tab";
import { addPeople, continueLabel, initialPicks, invitationsLabel, peopleToInvite, pickAll, readAddresses, setPick, type ColleaguePick, type PeopleChoice, type TypedPerson } from "./people";
import { SetupFoot, SetupProblem, useFocusBack } from "./setup-parts";
import {
  addTeam,
  companyKindLabel,
  dropEmptyAdded,
  MAX_TEAMS,
  plannedFolders,
  renameTeam,
  rowsFromSuggestions,
  rowToFix,
  teamsOn,
  teamsProblems,
  toggleTeam,
  withMade,
  withPeople,
  withSuggestions,
  type TeamRow,
} from "./teams";
import type { BusinessType, Colleague, OnboardingState } from "./types";

const NOBODY: readonly Colleague[] = [];

/** Beside each other the two lists scroll by themselves, so that the title and the buttons always show. The numbers are what stands over and under them. */
const COLUMN = "flex min-h-0 min-w-0 flex-col min-[860px]:max-h-[max(272px,calc(100svh-242px-var(--guest-top)))]";
const HEAD = "flex h-8 shrink-0 items-start justify-between gap-3";
const HEADING = "shrink-0 text-[15px] leading-[22px] font-semibold";

/**
 * The second step: the company's team folders at the left, its people at the right. Continue makes the
 * folders, sends the invitations and opens the workspace (finish-setup.ts). What went through stays when
 * something else doesn't, so another try never makes a folder or invites somebody twice.
 */
export function FoldersStep({ person, state, back }: { person: { id: string; email: string }; state: OnboardingState; back?: GuestFrameProps["back"] }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { workspaceId, company } = state;
  const [draft, change, forget] = useDraft(`${person.id}.${workspaceId}.folders`, EMPTY_FOLDERS);

  const suggested = useQuery(suggestedTeamsQuery(workspaceId));
  const teams = useQuery(teamsQuery(workspaceId));
  const people = useQuery(peopleQuery(workspaceId));
  const invitations = useQuery(invitationsQuery(workspaceId));
  const capabilities = useQuery(capabilitiesQuery());
  const needed = [suggested, teams, people, invitations];
  const missing = needed.find((query) => query.isError && query.data === undefined);
  const ready = needed.every((query) => query.data !== undefined);

  // Folders ----------------------------------------------------------------------------------------------
  const kind = (suggested.data?.businessType ?? company.businessType) as BusinessType;
  const chosenBefore = state.steps.teams !== "pending";
  const rows = useMemo(() => {
    if (!suggested.data || !teams.data) return [];
    const list = suggested.data.suggested;
    const own = draft.rows === null ? rowsFromSuggestions(list, { off: chosenBefore }) : draft.businessType === kind ? draft.rows : withSuggestions(draft.rows, list);
    return withMade(own, teams.data);
  }, [suggested.data, teams.data, draft.rows, draft.businessType, kind, chosenBefore]);
  const setRows = (next: TeamRow[]) => change({ rows: next, businessType: kind });
  const [editing, setEditing] = useState<{ key: string; before: string } | null>(null);
  const problems = teamsProblems(rows);
  const full = teamsOn(rows).length >= MAX_TEAMS;
  const general = teams.data?.find((team) => team.isGeneral) ?? GENERAL;

  function doneEditing(how: "kept" | "left" | "back") {
    if (!editing) return;
    const row = rows.find((item) => item.key === editing.key);
    setEditing(null);
    if (how !== "left") setNamed(editing);
    // A folder always has a name. One that never had any goes away again.
    if (row && (how === "back" || !row.name.trim())) setRows(dropEmptyAdded(renameTeam(rows, row.key, editing.before)));
  }

  // The keyboard goes on from the pencil it came from, or from "Add a folder" with a new one, to add the next.
  const foldersList = useRef<HTMLDivElement>(null);
  const [named, setNamed] = useState<typeof editing>(null);
  useEffect(() => {
    if (!named) return;
    const [pencil, more] = [`[data-rename="${named.key}"]`, "[data-add-folder]"].map((one) => foldersList.current?.querySelector<HTMLElement>(one));
    (named.before ? pencil : (more ?? pencil))?.focus();
  }, [named]);

  const [changingKind, setChangingKind] = useState(false);
  async function changeKind(businessType: BusinessType) {
    setChangingKind(true);
    setRows(withPeople(rows, [...choice.picks, ...choice.typed]));
    try {
      storeState(queryClient, await onboardingApi.changeCompany(workspaceId, { businessType }));
      await queryClient.refetchQueries({ queryKey: suggestedTeamsQuery(workspaceId).queryKey });
    } catch (error) {
      toast.error(failureText(error, "Couldn't change it. Try again."));
    } finally {
      setChangingKind(false);
    }
  }

  // People -----------------------------------------------------------------------------------------------
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const [fieldProblem, setFieldProblem] = useState(draft.problem);
  const [newest, setNewest] = useState<{ email: string } | null>(null);
  const colleagues = people.data?.suggested ?? NOBODY;
  const domain = people.data?.domain ?? null;
  const choice: PeopleChoice = {
    picks: colleagues.map((colleague) => draft.picks.find((pick) => pick.userId === colleague.userId) ?? initialPicks([colleague])[0]!),
    typed: draft.typed,
  };
  const folders: PersonFolder[] = [{ ...general, key: null }, ...teamsOn(rows).map(({ key, name, color, icon }) => ({ key, name, color, icon }))];
  const setTyped = (email: string, next: Partial<TypedPerson>) => change((last) => ({ typed: last.typed.map((item) => (item.email === email ? { ...item, ...next } : item)) }));
  const setColleague = (userId: string, next: Partial<ColleaguePick>) => change({ picks: setPick(choice.picks, userId, next) });

  /** What is typed becomes people on the list; what isn't an address stays in the field. */
  function add(text: string): PeopleChoice | null {
    const added = addPeople(choice, text, { domain, ownEmail: person.email, colleagues, role: draft.role, folder: draft.folder });
    // The next one goes to the same folder, and never to the same role: nobody is made an admin by accident.
    change({ picks: [...added.picks], typed: [...added.typed], text: added.rest, problem: added.rest ? added.problem : null, role: added.rest ? draft.role : "member" });
    setFieldProblem(added.problem);
    if (added.newest) setNewest({ email: added.newest });
    return added.rest ? null : added;
  }

  const invited = useMemo(() => new Set(invitations.data?.map(({ email }) => email.toLowerCase())), [invitations.data]);
  const outcomeOf = (email: string) => draft.progress.people[email.toLowerCase()];
  const isOut = (email: string) => invited.has(email.toLowerCase()) || outcomeOf(email)?.out === true;
  const reasonFor = (email: string) => {
    const outcome = outcomeOf(email);
    return outcome && !outcome.out && !isOut(email) ? outcome.reason : undefined;
  };
  /** Invited before, by somebody or in another tab, and not on the lists here. */
  const others = (invitations.data ?? []).filter(
    ({ email }) => !draft.typed.some((item) => item.email === email.toLowerCase()) && !colleagues.some((colleague) => colleague.email.toLowerCase() === email.toLowerCase()),
  );
  const asked = peopleToInvite(colleagues, choice, rows).filter(({ email }) => !isOut(email));
  /** The colleagues with a tick beside them: nobody can be left out whose invitation is out. */
  const withTick = choice.picks.filter((_, index) => !isOut(colleagues[index]!.email));
  const anyTicked = withTick.some((pick) => pick.checked);
  const refused = asked.filter(({ email }) => reasonFor(email));
  // One reason for all of them stands beside the buttons, in full. Each row has its own only when they differ.
  const reasons = new Set(refused.map(({ email }) => reasonFor(email)));
  const problemOf = (email: string) => (reasonFor(email) ? (reasons.size > 1 ? reasonFor(email) : "Not sent") : undefined);

  // The first thing to type in, as soon as it is there. On a phone the keyboard would hide the folders.
  useEffect(() => {
    if (ready && document.activeElement === document.body && !window.matchMedia("(pointer: coarse)").matches) field.current?.focus({ preventScroll: true });
  }, [ready]);

  // Who may join by themselves ------------------------------------------------------------------------------
  const join = people.data?.domainJoin;
  const joinable = Boolean(join?.available || join?.enabled);
  const joinOn = joinable && (draft.domainJoin ?? true);

  // Continue ---------------------------------------------------------------------------------------------------
  const [busy, setBusy] = useState<"on" | "back" | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; fallback: string } | null>(null);
  const keepFocus = useFocusBack(busy !== null);

  async function open() {
    forget();
    await openWorkspace(queryClient, navigate, workspaceId, { replace: true });
    // What setup was at is over, and what it made is new.
    queryClient.removeQueries({ queryKey: onboardingKeys.resume });
    void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId] });
  }

  async function goOn(withoutRefused = false) {
    if (busy) return;
    // What was handed back as no address stays in the field until somebody has looked at it.
    const everyone = !draft.text.trim() ? choice : fieldProblem ? null : add(draft.text);
    const kept = dropEmptyAdded(rows);
    setEditing(null);
    setRows(kept);
    if (!everyone) return field.current?.focus();
    // Its name opens, and the list goes there: what stops Continue can be out of sight.
    const wrong = rowToFix(kept);
    if (wrong) return setEditing(editing?.key === wrong.key ? editing : { key: wrong.key, before: wrong.name });

    const plan: SetupPlan = {
      folders: plannedFolders(kept),
      people: peopleToInvite(colleagues, everyone, kept),
      domainJoin: join?.domain && joinable ? { now: join.enabled, wanted: joinOn } : null,
    };
    const calls: SetupCalls = {
      state: () => onboardingApi.getState(workspaceId),
      createTeams: async (input) => {
        const made = await onboardingApi.createTeams(workspaceId, input);
        // From here on their rows only show that they are there.
        queryClient.setQueryData<Team[]>(queryKeys.teams(workspaceId), (list = []) => [...list.filter((team) => !made.teams.some((other) => other.id === team.id)), ...made.teams]);
        return made;
      },
      teams: () => api.listTeams(workspaceId),
      addTeam: ({ name, color }) => api.createTeam(workspaceId, { name, color }),
      setStep: (step, status) => onboardingApi.setStep(workspaceId, step, status),
      invitations: () => queryClient.fetchQuery({ ...invitationsQuery(workspaceId), staleTime: 0 }),
      invite: (input) => api.createInvitation(workspaceId, input),
      setDomainJoin: (enabled) => onboardingApi.setDomainJoin(workspaceId, enabled),
      finish: () => onboardingApi.finish(workspaceId),
    };
    keepFocus();
    setBusy("on");
    setFailure(null);
    const result = await oneTabAtATime(workspaceId, () => finishSetup(plan, calls, { before: draft.progress, withoutRefused, onProgress: (progress) => change({ progress }) }));
    if (result.done) return open();
    setFailure(failureOf(result));
    setBusy(null);
  }

  async function goBack() {
    keepFocus();
    setBusy("back");
    setFailure(null);
    try {
      storeState(queryClient, await onboardingApi.goTo(workspaceId, "company"));
    } catch (error) {
      const now = isApiError(error) && error.status === 409 ? await onboardingApi.getState(workspaceId).catch(() => null) : null;
      // Another tab finished: there is nothing to go back to.
      if (now?.step === "finished") return open();
      setFailure({ error, fallback: "Couldn't go back." });
      setBusy(null);
    }
  }

  // Drawing --------------------------------------------------------------------------------------------------------
  const shownPeople = draft.typed.length + colleagues.length + others.length;
  const many = Math.max(rows.length, shownPeople) >= 6;
  const list = cn(ROWS, many && MANY_ROWS);
  const link = company.slug && capabilities.data && capabilities.data.signup?.mode !== "invite" ? urlIn(company.slug, at.home()) : null;
  let problem: ReactNode = null;
  if (failure) problem = <SetupProblem {...failure} slug={company.slug} />;
  else if (refused.length && !busy) {
    problem = `${refused.length === 1 ? "One invitation" : `${refused.length} invitations`} didn't go out.${reasons.size === 1 ? ` ${[...reasons][0]}` : ""}`;
  }

  return (
    <GuestFrame
      title={
        <>
          Which teams work at <bdi>{company.shortName}</bdi>?
        </>
      }
      width={900}
      account
      back={back}
      busy={!ready && !missing}
    >
      <ShortcutScope page render={<section aria-label="Team folders and people" />} className={cn(SHEET, SHEET_PADDING, "sm:pb-7")}>
        <SheetHead className="pb-[22px]" />
        {missing ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
            <p role="alert" className="text-sm text-destructive">
              {failureText(missing.error, "Couldn't load your folders.")}
            </p>
            <Button variant="outline" onClick={() => void Promise.all(needed.filter((query) => query.isError).map((query) => query.refetch()))}>
              Try again
            </Button>
          </div>
        ) : (
          <div inert={busy !== null} className="grid gap-x-10 gap-y-7 min-[860px]:grid-cols-[minmax(0,470fr)_minmax(0,332fr)]">
            <div ref={foldersList} className={cn(COLUMN, list)}>
              <div className={HEAD}>
                <h2 className={HEADING}>Team Folders</h2>
                {ready ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={changingKind}
                      render={
                        <ChoiceButton variant="ghost" className="-mt-[3px] -mr-1.5 max-sm:min-h-11 max-sm:-mt-[11px]">
                          {companyKindLabel(kind)}
                        </ChoiceButton>
                      }
                    />
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuRadioGroup value={kind} onValueChange={(value) => value !== kind && void changeKind(value as BusinessType)}>
                        {BUSINESS_TYPES.map(({ value, label }) => (
                          <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                            {label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
              {ready ? (
                <>
                  <ul className={cn(list, "min-h-0 min-[860px]:overflow-y-auto")}>
                    <GeneralRow team={general} many={many} />
                    {rows.map((row) => (
                      <FolderRow
                        key={row.key}
                        row={row}
                        many={many}
                        editing={editing?.key === row.key}
                        // Nobody has to read that a name is missing while they are about to type it.
                        problem={row.name.trim() ? problems[row.key] : undefined}
                        full={full}
                        onToggle={(on) => setRows(toggleTeam(rows, row.key, on))}
                        onRename={(name) => setRows(renameTeam(rows, row.key, name))}
                        onEdit={() => setEditing({ key: row.key, before: row.name })}
                        onDone={doneEditing}
                      />
                    ))}
                  </ul>
                  {full ? null : (
                    <AddFolderRow
                      many={many}
                      onClick={() => {
                        const added = addTeam(rows);
                        setRows(added.rows);
                        setEditing({ key: added.key, before: "" });
                      }}
                    />
                  )}
                </>
              ) : (
                <FoldersWaiting />
              )}
            </div>

            <div className={cn(COLUMN, list)}>
              <div className={HEAD}>
                <h2 className={HEADING}>
                  <label htmlFor={fieldId}>Invite your team</label>
                </h2>
                <span className="text-xs leading-[22px] text-muted-foreground">{invitationsLabel(asked.length)}</span>
              </div>
              <PersonField
                ref={field}
                id={fieldId}
                text={draft.text}
                domain={domain}
                problem={fieldProblem}
                many={many}
                onText={(text) => {
                  setFieldProblem(null);
                  change({ text, problem: null });
                }}
                onAdd={(text, whole) => {
                  // Leaving the field with half an address in it: it waits there.
                  if (whole && readAddresses(text, null).rejected.length) return;
                  add(text);
                }}
                onRemoveLast={() => change((last) => ({ typed: lastRemovable(last.typed, isOut) }))}
              >
                <FolderMenu
                  who="Who you add next"
                  folders={folders}
                  folder={draft.folder}
                  role={draft.role}
                  onFolder={(folder) => change({ folder })}
                  onRole={(role) => change({ role })}
                />
              </PersonField>
              <p id={`${fieldId}-problem`} role="alert" className="shrink-0 px-2 text-xs text-destructive [overflow-wrap:anywhere] empty:hidden">
                {fieldProblem}
              </p>
              {ready ? null : <span aria-hidden className="h-12 animate-pulse rounded-[14px] bg-muted motion-reduce:animate-none" />}
              {ready ? (
                <People
                  many={many}
                  everyone={withTick.length > 1 ? { label: anyTicked ? "Invite none" : "Invite all", onClick: () => change({ picks: pickAll(choice.picks, !anyTicked) }) } : undefined}
                  newest={newest}
                  typed={[
                    ...[...draft.typed].reverse().map(({ email, role, folder }) => (
                      <PersonRow key={email} email={email} many={many} out={isOut(email)} problem={problemOf(email)}>
                        <FolderMenu
                          who={email}
                          folders={folders}
                          folder={folder}
                          role={role}
                          onFolder={(next) => setTyped(email, { folder: next })}
                          onRole={(next) => setTyped(email, { role: next })}
                          onRemove={() => change((last) => ({ typed: last.typed.filter((item) => item.email !== email) }))}
                        />
                      </PersonRow>
                    )),
                    ...others.map(({ id, email }) => <PersonRow key={id} email={email} many={many} out />),
                  ]}
                  colleagues={colleagues.map((colleague, index) => {
                    const pick = choice.picks[index]!;
                    const out = isOut(colleague.email);
                    return (
                      <PersonRow
                        key={colleague.userId}
                        name={colleague.name}
                        email={colleague.email}
                        picture={colleague.image}
                        many={many}
                        out={out}
                        pick={out ? undefined : { checked: pick.checked, onChange: (checked) => setColleague(colleague.userId, { checked }) }}
                        problem={pick.checked ? problemOf(colleague.email) : undefined}
                      >
                        <FolderMenu
                          who={colleague.name || colleague.email}
                          folders={folders}
                          folder={pick.folder}
                          role={pick.role}
                          disabled={!pick.checked}
                          onFolder={(folder) => setColleague(colleague.userId, { folder })}
                          onRole={(role) => setColleague(colleague.userId, { role })}
                        />
                      </PersonRow>
                    );
                  })}
                />
              ) : null}
              {link ? <CopyLinkRow link={link} many={many} /> : null}
              {join?.domain ? (
                <div className="flex min-h-9 shrink-0 items-center gap-2.5 pr-3.5 pl-2 text-sm text-muted-foreground max-sm:min-h-11">
                  <div className="min-w-0 flex-1">
                    <Hint text={`With a verified @${join.domain} email, as Member in General. You pick their team folders later.`}>
                      <label htmlFor={`${fieldId}-join`} className="[overflow-wrap:anywhere]">
                        Let anyone at {join.domain} join
                      </label>
                    </Hint>
                    {joinable ? null : <p className="text-xs">{join.reason ?? "Not available for this address."}</p>}
                  </div>
                  <Switch id={`${fieldId}-join`} size="sm" checked={joinOn} disabled={!joinable} onCheckedChange={(on) => change({ domainJoin: on })} />
                </div>
              ) : null}
            </div>
          </div>
        )}

        <SetupFoot step={2} problem={problem} className="pt-[22px]">
          <Button variant="outline" size="page" shortcut="mod+[" className="h-10" disabled={busy === "on"} loading={busy === "back"} onClick={() => void goBack()}>
            Back
          </Button>
          {refused.length > 0 ? (
            <Button variant="outline" size="page" className="h-10" disabled={busy !== null} onClick={() => void goOn(true)}>
              Go on without them
            </Button>
          ) : null}
          <Button size="page" shortcut="mod+enter" className="h-10" disabled={!ready || busy === "back"} loading={busy === "on"} onClick={() => void goOn()}>
            {refused.length > 0 || (failure && busy === null) ? "Try again" : continueLabel(asked.length)}
          </Button>
        </SetupFoot>
      </ShortcutScope>
    </GuestFrame>
  );
}

/** Until the workspace's own is there. */
const GENERAL = { name: "General", isGeneral: true, color: "saffron" } as const;

/** What didn't go through, or null when it was only invitations: their rows say why. */
function failureOf(result: Extract<SetupResult, { done: false }>): { error: unknown; fallback: string } | null {
  if (result.error === null) return null;
  return { error: result.error, fallback: result.at === "finish" ? "Couldn't finish. Try again." : "Something went wrong. Try again." };
}

/** Without the one who was added last. An invitation that is out can't be taken back here. */
function lastRemovable(typed: readonly TypedPerson[], isOut: (email: string) => boolean): TypedPerson[] {
  const last = typed.at(-1);
  return last && !isOut(last.email) ? typed.slice(0, -1) : [...typed];
}

const LINK_NOTE = "People who open it ask to join. You say yes in your Inbox.";

/** The workspace's own address. There is no link that lets people in by itself. */
function CopyLinkRow({ link, many }: { link: string; many: boolean }) {
  const copy = () =>
    void navigator.clipboard.writeText(link).then(
      () => toast.success("Invite link copied", { description: LINK_NOTE }),
      () => toast.error("Couldn't copy the link"),
    );
  return (
    <Tooltip>
      <TooltipTrigger
        delay={400}
        render={
          <button
            type="button"
            aria-description={LINK_NOTE}
            onClick={copy}
            className={cn(
              "flex h-11 shrink-0 items-center gap-2.5 rounded-[14px] px-2 text-[15px] leading-5 text-link outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
              many && "[@media(min-width:860px)_and_(max-height:911px)]:h-10",
            )}
          />
        }
      >
        <span className="flex size-[26px] items-center justify-center">
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} aria-hidden className="size-4" />
        </span>
        Copy an invite link
      </TooltipTrigger>
      <TooltipContent>{LINK_NOTE}</TooltipContent>
    </Tooltip>
  );
}
