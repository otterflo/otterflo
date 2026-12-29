import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { isEditableTarget, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_PADDING, SheetHead, type GuestFrameProps } from "@/features/auth/guest-frame";
import { invitationsQuery } from "@/features/settings/api";
import { OnboardingAddressField, slugBlocks, slugBlockText, slugToSend, suggestedSlug } from "@/features/workspaces/onboarding-address";
import { useSlugCheck } from "@/features/workspaces/slug-check";
import { meQuery, queryKeys, teamsQuery } from "@/lib/api/queries";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { onboardingApi, peopleQuery, suggestedTeamsQuery } from "./api";
import { blankCompanyInput, changesOver, companyChange, companyInput, findingsFromCompany, logoFromFile, plainNameProblem } from "./company";
import { CompanyParts, CompanyPartsWaiting } from "./company-parts";
import { EMPTY_COMPANY, useDraft } from "./draft";
import { keptFindings, removeFinding, setValue, undoLastRemove, undoRemove, valueOf, type FindingsDraft } from "./findings";
import { readsFirst } from "./lookup";
import { oneTabAtATime } from "./one-tab";
import { writePendingSignUp } from "./pending-signup";
import { SetupFoot, useFocusBack } from "./setup-parts";
import { companyScreen } from "./steps";
import type { FindingKind, FindingValue, OnboardingResume, OnboardingState } from "./types";
import { useCompanyLookup } from "./use-company-lookup";
import { WebsiteField, WebsiteNote, WebsiteRead } from "./website-field";

const REMOVED: Partial<Record<FindingKind, string>> = { logo: "Logo removed", colors: "Color removed", enrichment: "Size and place removed" };

/**
 * The first step: the company's website and what it says about the company, to change and to confirm.
 * Without a website, or when it can't be read, the same sheet is filled in by hand.
 *
 * Confirming makes the workspace. Coming back to it shows the company as it was confirmed, and only
 * what changes then is sent.
 */
export function CompanyStep({
  person,
  resume,
  another = false,
  plain = false,
  onDone,
  onElsewhere,
  back,
  above,
}: {
  person: { id: string; name: string; email: string };
  /** What the server knows of this person's setup. */
  resume: OnboardingResume;
  /** One more company, for somebody who has a workspace already: it starts from nothing. */
  another?: boolean;
  /** They said before that there is no website. */
  plain?: boolean;
  /** The company is confirmed: its folders come next. */
  onDone: (state: OnboardingState) => void;
  /** Its setup was finished in another tab: there is nothing left to do here but open it. */
  onElsewhere: (workspaceId: string) => void;
  back?: GuestFrameProps["back"];
  /** Over the sheet. */
  above?: ReactNode;
}) {
  const queryClient = useQueryClient();
  // The workspace, once it is made and this step is still open.
  const [made, setMade] = useState<OnboardingState | null>(null);
  const state = made ?? (another ? null : resume.onboarding);
  const empty = useMemo(() => (plain ? { ...EMPTY_COMPANY, blank: true } : EMPTY_COMPANY), [plain]);
  const [draft, change, forget] = useDraft(`${person.id}.${state?.workspaceId ?? (another ? "another" : "first")}`, empty);
  const verified = resume.person.emailVerified;
  const website = useCompanyLookup({ on: !state, known: another ? null : resume.lookup, verified, email: another ? null : person.email, draft, change });
  const { lookup, ready, reading } = website;

  // What was found, and what the person made of it -------------------------------------------------
  const findings = useMemo(() => (state ? findingsFromCompany(state.company) : website.findings), [state, website.findings]);
  const which = !state && (draft.blank || draft.mine) ? "own" : "found";
  const edits = draft[which];
  const edit = (next: (edits: FindingsDraft) => FindingsDraft) => change((last) => ({ [which]: next(last[which]) }));
  const kept = keptFindings(findings, edits);
  const name = valueOf(kept, "name");
  const named = Boolean(name?.name.trim());

  const screen = state ? "parts" : SCREENS[companyScreen(lookup, { plain: draft.blank || draft.mine, verified })];
  const view = screen === "ask" && website.starting ? "waiting" : screen;

  // The workspace's address --------------------------------------------------------------------------
  const newSlug = draft.slug !== null && draft.slug !== state?.company.slug;
  const shortName = name?.shortName.trim() || name?.name.trim() || "";
  const slug = draft.slug ?? state?.company.slug ?? (named ? suggestedSlug(another ? "" : person.email, shortName) : "");
  const address = { slug, edited: newSlug };
  const check = useSlugCheck(slug, { current: state?.company.slug, workspaceId: state?.workspaceId });
  const blocked = slugBlocks(address, check);

  // Fields -------------------------------------------------------------------------------------------
  const siteField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const lineField = useRef<HTMLInputElement>(null);
  const [nameLeft, setNameLeft] = useState(false);
  // Whoever began by hand keeps the name's field: it must not go away under them when the website's name comes.
  const known = which === "found" && findings.some((finding) => finding.kind === "name");
  // The first thing to type in, when nobody is typing anywhere. On a phone the keyboard would hide the rest.
  useEffect(() => {
    if (view === "waiting" || document.activeElement !== document.body || window.matchMedia("(pointer: coarse)").matches) return;
    const field = (view === "ask" ? siteField : known ? lineField : nameField).current;
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the page changes, not when a name comes
  }, [view]);

  // Taken away, and back again -----------------------------------------------------------------------
  const undos = useRef<Array<() => void>>([]);
  function takeAway(kind: FindingKind, left?: FindingValue) {
    const before = valueOf(kept, kind);
    if (!before) return;
    edit((last) => (left ? setValue(last, findings, left) : removeFinding(last, kind)));
    const undo = () => {
      undos.current = undos.current.filter((other) => other !== undo);
      change((last) => ({ [which]: left ? setValue(last[which], findings, before) : undoRemove(last[which], kind) }));
    };
    undos.current.push(undo);
    toast(REMOVED[kind] ?? "Removed", { action: { label: "Undo", onClick: undo } });
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event.target) || !matchesShortcut(event, "mod+z")) return;
      const undo = undos.current.at(-1);
      if (!undo && edits.removed.length === 0) return;
      event.preventDefault();
      if (undo) undo();
      else edit(undoLastRemove);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Without a website, or back to what it said ---------------------------------------------------------
  function toggle(blank: boolean) {
    website.dismiss();
    change({ blank, website: null });
    // The field that is left takes the focus with it.
    requestAnimationFrame(() => (blank ? nameField : lineField).current?.focus({ preventScroll: true }));
  }

  // Continue -------------------------------------------------------------------------------------------
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const keepFocus = useFocusBack(busy);
  const [workspacesBefore] = useState(() => new Set(queryClient.getQueryData(meQuery().queryKey)?.workspaces.map(({ id }) => id)));
  const openBefore = useRef(resume.onboarding?.workspaceId ?? null);

  async function confirm() {
    keepFocus();
    setBusy(true);
    setProblem(null);
    await oneTabAtATime(person.id, send).finally(() => setBusy(false));
  }

  async function send() {
    let current = state;
    let unsaved = false;
    try {
      if (!current) {
        // A setup this page doesn't know of: the answer to an earlier try got lost, or another tab was faster. There is never a second one.
        const open = (await onboardingApi.resume()).onboarding;
        if (open && open.workspaceId !== openBefore.current) current = open;
      }
      if (current) {
        const changed = companyChange(current.company, state ? edits : changesOver(current.company, kept), newSlug ? slug : undefined);
        unsaved = Boolean(changed);
        if (changed) current = await onboardingApi.changeCompany(current.workspaceId, changed);
        unsaved = false;
      } else {
        const input = ready && !draft.blank ? companyInput(lookup!, findings, edits) : blankCompanyInput(edits);
        const wanted = slugToSend(address, check);
        current = await onboardingApi.confirmCompany(wanted ? { ...input, slug: wanted } : input);
      }
      forget();
      writePendingSignUp(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      const { workspaceId } = current;
      const next = Promise.all([
        queryClient.prefetchQuery(suggestedTeamsQuery(workspaceId)),
        queryClient.prefetchQuery(teamsQuery(workspaceId)),
        queryClient.prefetchQuery(peopleQuery(workspaceId)),
        queryClient.prefetchQuery(invitationsQuery(workspaceId)),
      ]);
      const done = await onboardingApi.setStep(workspaceId, "company", "done");
      // The next step opens with its folders in it, unless they take long.
      await Promise.race([next, new Promise((resolve) => setTimeout(resolve, 1_500))]);
      onDone(done);
    } catch (error) {
      // What went through stays: the next try changes it, or only goes on.
      if (current) setMade(current);
      if (isApiError(error) && error.status === 409 && current) {
        const now = await onboardingApi.getState(current.workspaceId).catch(() => null);
        // Another tab finished: there is nothing left to do here but open it.
        if (now?.step === "finished") {
          if (unsaved) toast("This company is set up already", { description: "Your last changes here weren't saved. Its name and address are in Settings › General." });
          forget();
          return onDone(now);
        }
      } else if (isApiError(error) && error.status === 409) {
        const me = await queryClient.fetchQuery({ ...meQuery(), staleTime: 0 }).catch(() => null);
        const theirs = me?.workspaces.find(({ id }) => !workspacesBefore.has(id));
        if (theirs) return onElsewhere(theirs.id);
        // A name that was free a moment ago: the field says so itself, as soon as it knows.
        await queryClient.invalidateQueries({ queryKey: ["workspace-addresses", "check"] });
      }
      setProblem(failureText(error, "Couldn't make the workspace. Try again."));
    }
  }

  function retype(value: string) {
    setProblem(null);
    change({ slug: value });
  }

  const toRead = !state && (view === "ask" || readsFirst({ ...website, byHand: draft.blank }));
  function goOn() {
    if (toRead) return website.read();
    if (!plainNameProblem(name?.name ?? "") && !blocked) void confirm();
  }
  const off = view === "waiting" || (view === "ask" && website.site.trim() === "") || (view === "parts" && !toRead && (!named || blocked));
  const goOnByKey = () => {
    if (!off && !busy) goOn();
  };

  // Drawing ----------------------------------------------------------------------------------------------
  const failed = !state && !draft.blank && lookup?.status === "failed";
  let reason: string | null = null;
  if (!state && view === "parts" && !reading) {
    if (failed) reason = `${lookup.error?.message ?? "We couldn't read your site."} Fill in the basics.`;
    else if (draft.blank || !lookup) reason = website.unread ? "Look it up, or fill in the basics." : "No website to read. Fill in the basics.";
    else if (!ready) reason = "We only read websites for confirmed email addresses. Fill in the basics.";
    else if (website.findings.length === 0) reason = "It says nothing about your company. Fill in the basics.";
  }

  return (
    <GuestFrame title="What’s your company’s website?" line="We read its public pages and fill this in" width={720} account back={back}>
      <ShortcutScope page className="flex w-full flex-col gap-3">
        {above}
        <section aria-label="Your company" className={cn(SHEET, SHEET_PADDING, "sm:pb-7")}>
          <SheetHead className="pb-[22px]" />
          {/* What would be typed while it is on its way wouldn't be in it. */}
          <div inert={busy}>
            {state ? (
              <div className="pb-6">
                <WebsiteRead website={state.company.domain} />
              </div>
            ) : (
              <div className="group/website">
                <WebsiteField
                  ref={siteField}
                  value={website.site}
                  mark={website.starting || reading ? "reading" : website.unread ? "unread" : ready && !draft.blank && website.site ? "read" : null}
                  unread={website.unread}
                  invalid={website.issue !== null}
                  onChange={website.type}
                  onRead={website.read}
                />
                <WebsiteNote
                  reading={reading}
                  mine={draft.mine}
                  problem={website.issue}
                  reason={reason}
                  onAgain={failed && !website.unread ? website.read : undefined}
                  onMine={view === "waiting" ? () => change({ mine: true }) : undefined}
                  toggle={
                    draft.blank
                      ? ready
                        ? { label: "Use what we found", onClick: () => toggle(false), hidden: false }
                        : null
                      : failed || (view === "parts" && !ready && !reading)
                        ? null
                        : { label: "We don’t have one", onClick: () => toggle(true), hidden: view === "parts" && !website.unread && !reading }
                  }
                />
              </div>
            )}
            {view === "waiting" ? <CompanyPartsWaiting /> : null}
            {view === "parts" ? (
              <CompanyParts
                findings={findings}
                draft={edits}
                known={known}
                choose={!state && !findings.some(({ kind }) => kind === "colors")}
                nameProblem={!named && (known || nameLeft) ? plainNameProblem("") : null}
                addressProblem={slugBlockText(address, check)}
                address={<OnboardingAddressField email={another ? "" : person.email} value={address} check={check} onChange={retype} />}
                nameRef={nameField}
                lineRef={lineField}
                onNameLeft={() => setNameLeft(true)}
                onContinue={goOnByKey}
                onValue={(value) => edit((last) => setValue(last, findings, value))}
                onRemove={takeAway}
                onLogo={(file) => void logoFromFile(file).then((logo) => edit((last) => setValue(last, findings, logo)))}
              />
            ) : null}
          </div>
          <SetupFoot step={1} problem={blocked ? null : problem} className={view === "ask" ? "pt-2.5" : "pt-7"}>
            <Button size="page" shortcut="mod+enter" className="h-10" disabled={off} loading={busy} onClick={goOn}>
              Continue
            </Button>
          </SetupFoot>
        </section>
      </ShortcutScope>
    </GuestFrame>
  );
}

const SCREENS = { website: "ask", reading: "waiting", findings: "parts", plain: "parts" } as const;
