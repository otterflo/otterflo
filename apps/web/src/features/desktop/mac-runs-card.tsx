import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { Alert02Icon, Download04Icon, HugeiconsIcon, LaptopProgrammingIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { AntigravitySetupRow, type AntigravityActions } from "./antigravity-row";
import { desktopMacRuns, type MacRuns, type WhenAway } from "./bridge";
import {
  adapterOffers,
  ANTIGRAVITY_ID,
  antigravityCodeProblem,
  antigravityRow,
  macRunsDescription,
  macRunsProblem,
  planSections,
  planWindowText,
  runsWithLines,
  WHEN_AWAY_OPTIONS,
  whenAwayLabel,
} from "./mac-runs";
import { desktopKeys } from "./queries";
import { KeepAwakeControl } from "@/features/run-locations/keep-awake";
import type { KeepAwake } from "@/features/run-locations/types";

/*
 * D19: "Run my tasks on this computer" on Settings › This computer. Tasks and chats the person starts can
 * run here, with their own agent on their own plan: Claude Code or Codex, and Antigravity for
 * chats they type (contracts/desktop.md, "Run my tasks on this computer"). Only they can send work
 * here; routines and teammates' requests never come.
 *
 * Install puts an agent's ACP adapter in the app's own folder when it isn't on this computer, one row
 * per agent. Antigravity's row turns it on after a notice, installs the pinned `agy` and signs in
 * with Google (antigravity-row.tsx). The plan's windows show as each agent reported them (Claude
 * Code in runs here, Codex when the app asks it, Antigravity's quota once it is reached), never
 * asked of Anthropic, OpenAI or Google by Otterflo.
 */

/** An agent's mark, its own tile. */
function AgentMark({ id, size = 15 }: { id: string; size?: number }) {
  return <AgentLogo agent={{ id, logo: id }} size={size} />;
}
export function MacRunsCard({
  macRuns,
  workspaceId,
  userId,
  device,
}: {
  macRuns: MacRuns;
  workspaceId: string;
  userId: string;
  /** This computer's name, for the description while it is off. */
  device: string;
}) {
  const queryClient = useQueryClient();
  const bridge = desktopMacRuns();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const key = desktopKeys.macRuns(userId, workspaceId);
  const offers = adapterOffers(macRuns);
  const antigravity = antigravityRow(macRuns);
  const marks = offers.length + (antigravity ? 1 : 0) > 1;
  const installing = offers.some((offer) => offer.installing) || (antigravity?.step === "install" && antigravity.installing);
  const problem = macRunsProblem(macRuns, failure) ?? offers.find((offer) => offer.problem)?.problem ?? antigravity?.problem ?? null;
  const runsWith = runsWithLines(macRuns);
  const plans = planSections(macRuns);

  const act = async (call: () => Promise<MacRuns>) => {
    setBusy(true);
    setFailure(null);
    try {
      queryClient.setQueryData(key, await call());
    } catch (error) {
      setFailure(error);
      // The app may have moved on (a sign-in it marked failed): read the card again.
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (on: boolean) => bridge && void act(() => bridge.setMacRuns(workspaceId, on, { userId }));
  const canInstall = (agent: string) => Boolean(bridge?.installAdapter || (agent === "claude-code" && bridge?.installClaudeAdapter));
  const install = async (agent: string) => {
    if (!bridge || !canInstall(agent)) return;
    setBusy(true);
    setFailure(null);
    // The call ends when the install does: read the card soon, so it shows the download going on.
    const soon = setTimeout(() => void queryClient.invalidateQueries({ queryKey: key }), 400);
    try {
      const installed = bridge.installAdapter
        ? await bridge.installAdapter(workspaceId, agent, { userId })
        : await bridge.installClaudeAdapter!(workspaceId, { userId });
      queryClient.setQueryData(key, installed);
    } catch {
      // The card's install line says why (the app keeps it).
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      clearTimeout(soon);
      setBusy(false);
    }
  };
  const setWhenAway = (whenAway: WhenAway) => bridge && void act(() => bridge.setWhenAway(workspaceId, whenAway, { userId }));
  const setKeepAwake = bridge?.setKeepAwake ? (keepAwake: KeepAwake) => void act(() => bridge.setKeepAwake!(workspaceId, keepAwake, { userId })) : undefined;

  // Antigravity: each call is there only in an app that has it.
  const options = { userId };
  const antigravityActions: AntigravityActions = {
    turnOn: bridge?.setAntigravity ? () => act(() => bridge.setAntigravity!(workspaceId, true, options)) : undefined,
    install: canInstall(ANTIGRAVITY_ID) ? () => install(ANTIGRAVITY_ID) : undefined,
    signIn: bridge?.signInAntigravity ? () => act(() => bridge.signInAntigravity!(workspaceId, options)) : undefined,
    sendCode: bridge?.sendAntigravityCode
      ? (code: string) =>
          act(() =>
            bridge.sendAntigravityCode!(workspaceId, code, options).catch((error: unknown) => {
              // Not a code: the card's own words; else the app's.
              throw new Error(antigravityCodeProblem(error));
            }),
          )
      : undefined,
    cancelSignIn: bridge?.cancelAntigravitySignIn ? () => act(() => bridge.cancelAntigravitySignIn!(workspaceId, options)) : undefined,
  };
  const turnOffAntigravity = bridge?.setAntigravity ? () => void act(() => bridge.setAntigravity!(workspaceId, false, options)) : undefined;
  const signOutAntigravity = bridge?.signOutAntigravity ? () => void act(() => bridge.signOutAntigravity!(workspaceId, options)) : undefined;

  return (
    <div className={cn("flex flex-col rounded-lg bg-background", macRuns.on ? "border-[1.5px] border-primary" : "border border-border")}>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-md bg-tint text-primary">
          <HugeiconsIcon icon={LaptopProgrammingIcon} strokeWidth={1.6} className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="text-sm font-semibold text-foreground">Run my tasks on this computer</span>
            <span className="flex h-[18px] items-center rounded-[4px] bg-tint px-1.5 text-[11px] font-medium text-primary">New</span>
          </span>
          <span className="text-xs text-muted-foreground">{macRunsDescription(macRuns.name ?? device, macRuns)}</span>
        </div>
        <Switch
          checked={macRuns.on}
          disabled={busy || installing || !bridge}
          onCheckedChange={(on) => toggle(on)}
          aria-label="Run my tasks on this computer"
        />
      </div>
      {offers.map((offer) => (
        <div key={offer.agent} className="flex items-center gap-3 border-t border-border py-3 pr-4 pl-[58px]">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
              {marks ? <AgentMark id={offer.agent} size={14} /> : null}
              {offer.title}
            </span>
            <span className="text-xs text-muted-foreground">{offer.detail}</span>
          </div>
          <Button
            size="sm"
            variant={offer.problem ? "outline" : "default"}
            disabled={busy || offer.installing || !canInstall(offer.agent)}
            onClick={() => void install(offer.agent)}
          >
            {offer.installing ? (
              <Spinner variant="current" data-icon="inline-start" className="size-3.5" />
            ) : (
              <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
            )}
            {offer.installing ? "Installing…" : offer.action}
          </Button>
        </div>
      ))}
      {antigravity ? <AntigravitySetupRow key={antigravity.step} row={antigravity} mark={marks} busy={busy} actions={antigravityActions} /> : null}
      {macRuns.on ? (
        <div className="flex flex-wrap gap-7 border-t border-border pt-3 pr-4 pb-3.5 pl-[58px]">
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">Who can send work here</span>
            <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
              <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0" />
              Only you
            </span>
          </div>
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">Runs with</span>
            {runsWith.map((line) => (
              <span key={line.id} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
                  <AgentMark id={line.id} />
                  {line.text}
                </span>
                {line.note ? <span className="max-w-[260px] pl-[21px] text-xs text-muted-foreground">{line.note}</span> : null}
                {line.quota ? <span className="pl-[21px] text-xs font-medium text-warning">{line.quota}</span> : null}
                {line.id === ANTIGRAVITY_ID && (signOutAntigravity || turnOffAntigravity) ? (
                  <span className="flex items-center gap-2.5 pl-[21px]">
                    {signOutAntigravity ? (
                      <Button variant="link" size="sm" disabled={busy} onClick={signOutAntigravity} className="h-auto px-0 font-normal text-muted-foreground hover:text-foreground">
                        Sign out
                      </Button>
                    ) : null}
                    {turnOffAntigravity ? (
                      <Button variant="link" size="sm" disabled={busy} onClick={turnOffAntigravity} className="h-auto px-0 font-normal text-muted-foreground hover:text-foreground">
                        Turn off
                      </Button>
                    ) : null}
                  </span>
                ) : null}
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">If this computer sleeps</span>
            <Select value={macRuns.whenAway} onValueChange={(value) => value && setWhenAway(value as WhenAway)} disabled={busy}>
              <SelectTrigger aria-label="If this computer sleeps" className="h-[26px] rounded-sm text-[13px]">
                <SelectValue>{(value: WhenAway) => whenAwayLabel(value)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {WHEN_AWAY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {macRuns.keepAwake ? <KeepAwakeControl value={macRuns.keepAwake} keepingAwake={macRuns.keepingAwake === true} disabled={busy} onChange={setKeepAwake} /> : null}
          {plans.map((plan) => (
            <div key={plan.id} className="flex flex-col gap-[5px]" title={plan.hint}>
              <span className="text-xs text-muted-foreground">{plan.title}</span>
              {plan.windows.map((window) => (
                <span
                  key={window.window}
                  className={cn("text-[13px] leading-[18px] font-medium", window.status === "rejected" ? "text-warning" : "text-foreground")}
                >
                  {planWindowText(window)}
                </span>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="flex items-center gap-1.5 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{problem}</span>
        </p>
      ) : null}
    </div>
  );
}
