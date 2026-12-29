import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs, HeaderButton, HeaderTime } from "@otterflo/ui/components/page-header";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { AiChat02Icon, Delete02Icon, HugeiconsIcon, Link01Icon, PlayIcon, Settings02Icon, UserSwitchIcon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut, formatShortcut, isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, namedParam } from "@/lib/links";
import { atTime, pageTime } from "@/lib/time";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { useNow } from "@/lib/use-now";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { PageTop } from "@/shell/page-top";
import { errorText, useDeleteRoutine, useRoutineAction } from "./api";
import { ChangeView } from "./change-view";
import { Details } from "./details";
import { canResume, canTakeOver } from "./display";
import { Instructions } from "./instructions";
import { Lanes } from "./lanes-section";
import { RoutineNow } from "./now-line";
import { PastRuns } from "./past-runs";
import type { RoutineSearch } from "./paths";
import { PausedLine } from "./paused-line";
import { RoutinePointing, useBringChat } from "./pointing";
import { FavoriteMenuItem } from "./routine-menu";
import { ALL_ROUTINES, RoutineNotHere, useRoutineHere } from "./routine-here";
import { RoutineName } from "./routine-name";
import { shownSecrets } from "./secret-store";
import { TakeOver } from "./take-over";
import type { Routine } from "./types";
import { useAskedFiring, useFirings } from "./use-firings";
import { copyRoutineLink, useRoutineActions } from "./use-routine-actions";
import { useRoutineHistory } from "./use-routine-history";
import { useGoing, useRoutineChat, type Going } from "./use-routines";
import { WebhookRow } from "./webhook-row";
import { WhatItWrites } from "./what-it-writes";
import { WhenRow } from "./when-row";

/*
 * A routine's page: what it does, in the words its runs read, when it runs, and what it wrote last. The
 * rest of what there is to know is a click away, and nothing on it is a form. What a person can do here
 * follows `canEdit` (its owner) and `canManage` (its owner, and the workspace's owners and admins).
 */

export function RoutinePage() {
  const here = useRoutineHere();
  const { routine } = here;
  const params = useParams({ strict: false }) as { routine: string };
  useCanonicalAddress(routine && here.isRead ? at.routine(routine) : null, !routine || !here.isRead || params.routine === namedParam(routine));
  if (routine) return <RoutineView key={here.id} routine={routine} />;
  return !here.isGone && here.read.isPending ? <PageSkeleton /> : <RoutineNotHere here={here} />;
}

/** As tall as what comes, so nothing jumps. */
function PageSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" aria-busy="true" aria-label="Loading the routine">
      <PageTop>
        <Skeleton className="h-3.5 w-48" />
      </PageTop>
      <PageBody>
        <div className="flex h-9 items-center">
          <Skeleton className="h-6 w-64" />
        </div>
        <div className="mt-2 flex h-7 items-center">
          <Skeleton className="h-3.5 w-52" />
        </div>
        <div className="mt-6 flex flex-col gap-5 py-1.5">
          <Skeleton className="h-3.5 w-5/6" />
          <Skeleton className="h-3.5 w-2/3" />
          <Skeleton className="h-3.5 w-3/4" />
        </div>
        <Skeleton className="mt-14 h-36 w-full rounded-xl" />
      </PageBody>
    </div>
  );
}

function RoutineView({ routine }: { routine: Routine }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as RoutineSearch;
  const { byId } = useTaskTeams();
  const team = byId.get(routine.folder.teamId);
  const history = useRoutineHistory(routine);
  const takenOver = history.changes?.find(({ kind }) => kind === "taken_over");
  const firings = useFirings(routine, takenOver?.at ?? null);
  const going = useGoing(routine);
  const picked = useAskedFiring(routine.id, search.run, firings.all);
  const [takingOver, setTakingOver] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [secret, setSecret] = useState(() => shownSecrets.peek(routine.id));
  useEffect(() => () => shownSecrets.forget(routine.id), [routine.id]);

  const scroller = useRef<HTMLDivElement>(null);
  /** Someone types on the page: ⌘⌫ and ⌘↵ are for their words. */
  const [isTyping, setIsTyping] = useState(false);
  const mayTake = canTakeOver(routine, { userId: me.user.id, role: workspace.role });
  useShortcut(scroller, "e", () => void navigate(at.editRoutine(routine)), { enabled: routine.canEdit });
  useShortcut(scroller, "t", () => setTakingOver(true), { enabled: mayTake });
  useShortcut(scroller, "mod+backspace", () => setDeleting(true), { enabled: routine.canManage && !isTyping });

  // A change has the page's place, and starts at its beginning.
  const change = history.changes && history.change;
  useLayoutEffect(() => {
    if (change) scroller.current?.scrollTo({ top: 0 });
  }, [change?.key]);

  const takeOver = useRoutineAction(workspace.id, "takeOver");
  const take = () =>
    takeOver.mutate(routine.id, {
      onSuccess: (taken) => {
        setTakingOver(false);
        if (taken.webhookSecret) setSecret(taken.webhookSecret);
        toast.success("It's yours now", { description: "It stays paused until you turn it on." });
      },
      onError: (error) => toast.error("Couldn't take it over", { description: errorText(error) }),
    });

  /** What of the page its address says, so a copied link and a reload keep it. */
  const go = (to: Pick<RoutineSearch, "run" | "tab">) => void navigate({ to: ".", search: (now: RoutineSearch) => ({ ...now, ...to }), replace: true });
  const webhook = routine.triggers.find((trigger) => trigger.kind === "webhook");
  const parts = { changes: history.changes, onShowChange: history.state.show };

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop
        actions={
          <>
            {routine.changedAt ? (
              <ChangedTime at={routine.changedAt} by={history.changes?.[0]?.by.text} open={history.state.open} onClick={() => (history.state.open ? history.state.close() : history.state.show())} />
            ) : null}
            <PageMenu routine={routine} team={team} onTakeOver={mayTake ? () => setTakingOver(true) : null} onDelete={() => setDeleting(true)} />
          </>
        }
      >
        <Crumbs
          items={[
            team ? { icon: <TeamFolderSquare team={team} size={16} />, label: team.name, render: <Link {...at.routines()} search={{ team: team.id }} /> } : ALL_ROUTINES,
            ...(routine.folder.projectId ? [{ label: routine.folder.name, render: <Link {...at.project({ id: routine.folder.projectId, name: routine.folder.name })} /> }] : []),
            { icon: <ColorIcon name="routines" />, label: routine.name },
          ]}
        />
      </PageTop>
      <RoutinePointing routine={routine} area={scroller}>
        <PageBody ref={scroller} onFocus={({ target }) => setIsTyping(isEditableTarget(target))} onBlur={() => setIsTyping(false)}>
          {change ? (
            <ChangeView routine={routine} change={change} changes={history.changes!} names={history.names} onBack={history.onBack} onDone={() => history.state.show()} />
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <RoutineName routine={routine} actions={<TitleActions routine={routine} going={going} isTyping={isTyping} />} />
                <WhenRow routine={routine} onSecret={setSecret} />
                {routine.state === "paused" ? <PausedLine routine={routine} onTakeOver={takingOver ? null : () => setTakingOver(true)} onDelete={() => setDeleting(true)} /> : null}
                {takingOver ? <TakeOver routine={routine} busy={takeOver.isPending} onCancel={() => setTakingOver(false)} onConfirm={take} /> : null}
                <RoutineNow routine={routine} going={going} />
                {webhook ? <WebhookRow routine={routine} trigger={webhook} secret={secret} onSecret={setSecret} firings={firings.all} /> : null}
              </div>
              <div className="flex flex-col gap-6 pt-6">
                <Instructions routine={routine} {...parts} />
                {routine.lanes.length ? (
                  <Lanes routine={routine} firings={firings} />
                ) : (
                  <WhatItWrites routine={routine} firings={firings.failed ? [] : firings.all} picked={picked} onNewest={() => go({ run: undefined })} {...parts} />
                )}
                <PastRuns routine={routine} firings={firings} tab={search.tab ?? null} onTab={(tab) => go({ tab: tab ?? undefined })} shownId={picked?.id ?? null} onPick={(firing) => go({ run: firing?.id })} />
                <Details routine={routine} />
              </div>
            </>
          )}
        </PageBody>
      </RoutinePointing>
      <DeleteRoutine routine={routine} open={deleting} onClose={() => setDeleting(false)} />
    </ShortcutScope>
  );
}

/** When it was changed last, and by whom. It opens its History, and closes it. */
function ChangedTime({ at, by, open, onClick }: { at: string; /** Not known until its History is read. */ by: string | undefined; open: boolean; onClick: () => void }) {
  const now = useNow(60_000);
  const label = `Changed ${by ? `by ${by} ` : ""}${atTime(at, now)}`;
  return (
    <HeaderTime time={pageTime(at, now)} label={label} aria-label={`History. ${label}`} aria-pressed={open} onClick={onClick} className="aria-pressed:bg-selected aria-pressed:text-foreground" />
  );
}

/** Run now, and the switch that turns it on and off. Who may do neither reads how it stands. */
function TitleActions({ routine, going, isTyping }: { routine: Routine; going: Going; isTyping: boolean }) {
  const actions = useRoutineActions();
  const paused = routine.state === "paused";
  // As the person left it, also while the server takes its time.
  const isOn = actions.turning ? actions.turning === "on" : !paused;
  const mayTurn = paused ? canResume(routine) : routine.canManage;
  // One run at a time, but a routine with lanes has one in each.
  const isBusy = !routine.lanes.length && (going.rows.length > 0 || going.unseen !== null);
  const mayRun = routine.canEdit && !isBusy && !actions.starting;
  const run = () => actions.run(routine);
  const turn = () => actions.setOn(routine, !isOn);
  const start = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const platform = useKbdPlatform();
  // ⌘↵ is the page's main thing: it turns a paused one on, and starts any other.
  const runKeys = paused ? "r" : "mod+enter";
  useShortcut(start, runKeys, run, { enabled: mayRun && (paused || !isTyping) });
  useShortcut(toggle, "p", turn, { enabled: mayTurn });
  useShortcut(toggle, "mod+enter", turn, { enabled: mayTurn && paused && !isTyping });
  return (
    <>
      {routine.canEdit ? (
        <KeyTooltip keys={runKeys}>
          <Button ref={start} variant="outline" size="page" loading={actions.starting} disabled={isBusy} aria-keyshortcuts={ariaKeyShortcut(runKeys, platform)} onClick={run}>
            <HugeiconsIcon icon={PlayIcon} strokeWidth={1.75} data-icon="inline-start" />
            {paused ? "Run once" : "Run now"}
          </Button>
        </KeyTooltip>
      ) : null}
      <span aria-hidden={routine.canManage} className="pl-[18px] text-sm text-muted-foreground first:pl-0 not-last:pr-1">
        {isOn ? "On" : "Paused"}
      </span>
      {routine.canManage ? (
        <KeyTooltip keys="p" label={isOn ? "Pause" : "Turn on"}>
          <Switch ref={toggle} aria-label="On" aria-keyshortcuts="P" checked={isOn} disabled={!mayTurn} onCheckedChange={turn} />
        </KeyTooltip>
      ) : null}
    </>
  );
}

function PageMenu({ routine, team, onTakeOver, onDelete }: { routine: Routine; team: TaskTeam | undefined; /** Null for who may not. */ onTakeOver: (() => void) | null; onDelete: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { show } = useChatBeside();
  const bring = useBringChat();
  const chatId = useRoutineChat()(routine);
  const { action, lanes, folder } = routine;
  const tasks = action.kind === "chat" || lanes.length ? null : folder.projectId ? at.project({ id: folder.projectId, name: folder.name }) : team ? at.team(team) : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<HeaderButton label="More" />} />
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onClick={() => bring(routine)}>
          <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} />
          Ask about this
        </DropdownMenuItem>
        {chatId ? (
          <DropdownMenuItem onClick={() => show(chatId, { focus: true })}>
            <ColorIcon name="chats" />
            Its chat
          </DropdownMenuItem>
        ) : tasks ? (
          <DropdownMenuItem render={<Link {...tasks} />}>
            <ColorIcon name="tasks" />
            Its tasks
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <FavoriteMenuItem routine={routine} />
        <DropdownMenuItem onClick={() => copyRoutineLink(workspace.slug, routine)}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
          Copy link
        </DropdownMenuItem>
        {routine.canEdit || onTakeOver ? <DropdownMenuSeparator /> : null}
        {routine.canEdit ? (
          <DropdownMenuItem onClick={() => void navigate(at.editRoutine(routine))}>
            <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} />
            All settings
            <Key keys="e" />
          </DropdownMenuItem>
        ) : null}
        {onTakeOver ? (
          <DropdownMenuItem onClick={onTakeOver}>
            <HugeiconsIcon icon={UserSwitchIcon} strokeWidth={1.5} />
            Take over
            <Key keys="t" />
          </DropdownMenuItem>
        ) : null}
        {routine.canManage ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
              Delete
              <Key keys="mod+backspace" />
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Key = ({ keys }: { keys: string }) => <DropdownMenuShortcut>{formatShortcut(keys, useKbdPlatform())}</DropdownMenuShortcut>;

function DeleteRoutine({ routine, open, onClose }: { routine: Routine; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { chosen } = useTeamFilter();
  const remove = useDeleteRoutine(workspace.id);
  const confirm = () =>
    remove.mutate(routine.id, {
      onSuccess: () => {
        onClose();
        toast.success(`Deleted ${routine.name}`);
        void navigate({ ...at.routines(), search: chosen ? { team: chosen } : {}, replace: true });
      },
      onError: (error) => toast.error("Couldn't delete it", { description: errorText(error) }),
    });
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete {routine.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            It stops for good, and its History and the list of its runs go with it. {routine.action.kind === "chat" ? "Its chat and everything it wrote stay." : "The tasks it made stay."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={remove.isPending} onClick={confirm}>
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
