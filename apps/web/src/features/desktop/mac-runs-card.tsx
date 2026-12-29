import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { Alert02Icon, Download04Icon, HugeiconsIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { KeepAwakeControl } from "@/features/run-locations/keep-awake";
import type { KeepAwake } from "@/features/run-locations/types";
import { saveAtOnce } from "@/features/settings/api";
import { CardHead, CardStrip, SettingsCard, SettingsRow } from "@/features/settings/settings-page";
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

/** An agent's picture: its logo, or the plain face. */
function AgentMark({ id }: { id: string }) {
  return <AgentLogo agent={{ id, logo: id }} size={20} />;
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

  // What the person sets shows at once, and goes back when the app refuses it.
  const settings = useMutation(
    saveAtOnce(queryClient, {
      queryKey: key,
      change: (data: MacRuns, { set }: { set: Partial<MacRuns>; call: () => Promise<MacRuns> }) => ({ ...data, ...set }),
      save: ({ call }) => call(),
      onSaved: (data) => queryClient.setQueryData(key, data),
    }),
  );
  const set = (value: Partial<MacRuns>, call: () => Promise<MacRuns>) => {
    setFailure(null);
    void settings.mutateAsync({ set: value, call }).catch(setFailure);
  };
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
  const toggle = (on: boolean) => bridge && set({ on }, () => bridge.setMacRuns(workspaceId, on, { userId }));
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
  const setWhenAway = (whenAway: WhenAway) => bridge && set({ whenAway }, () => bridge.setWhenAway(workspaceId, whenAway, { userId }));
  const setKeepAwake = bridge?.setKeepAwake ? (keepAwake: KeepAwake) => set({ keepAwake }, () => bridge.setKeepAwake!(workspaceId, keepAwake, { userId })) : undefined;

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
    <section aria-label="Run my tasks on this computer">
      <SettingsCard>
        <CardHead
          mark={<ColorIcon name="computer" size={32} />}
          title="Run my tasks on this computer"
          status={<Tag tone="blue">New</Tag>}
          line={macRunsDescription(macRuns.name ?? device, macRuns)}
          textWidth={160}
          action={
            <Switch
              checked={macRuns.on}
              disabled={installing || !bridge}
              aria-busy={settings.isPending || undefined}
              onCheckedChange={toggle}
              aria-label="Run my tasks on this computer"
            />
          }
        />
        {offers.length > 0 || antigravity || macRuns.on ? (
          <div className="border-t border-border">
            {offers.map((offer) => (
              <SettingsRow
                key={offer.agent}
                icon={marks ? <AgentMark id={offer.agent} /> : undefined}
                label={offer.title}
                description={offer.detail}
                height={52}
                controlWidth="auto"
                textWidth={280}
              >
                <Button variant="outline" loading={offer.installing} disabled={busy || !canInstall(offer.agent)} onClick={() => void install(offer.agent)}>
                  <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
                  {offer.installing ? "Installing…" : offer.action}
                </Button>
              </SettingsRow>
            ))}
            {antigravity ? <AntigravitySetupRow key={antigravity.step} row={antigravity} mark={marks} busy={busy} actions={antigravityActions} /> : null}
            {macRuns.on ? (
              <>
                <SettingsRow label="Who can send work here" controlWidth="auto">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                    Only you
                  </span>
                </SettingsRow>
                {runsWith.length > 0 ? <div className="flex min-h-9 items-center border-b border-border px-5 text-xs text-muted-foreground">Runs with</div> : null}
                {runsWith.map((line) => {
                  const plan = plans.find((each) => each.id === line.id);
                  return (
                    <SettingsRow
                      key={line.id}
                      icon={<AgentMark id={line.id} />}
                      label={line.text}
                      description={
                        line.note || line.quota || plan ? (
                          <>
                            {plan?.windows.map((window) => (
                              <span key={window.window} title={plan.hint} className={window.status === "rejected" ? "block text-destructive" : "block"}>
                                {planWindowText(window)}
                              </span>
                            ))}
                            {line.quota ? <span className="block text-destructive">{line.quota}</span> : null}
                            {line.note ? <span className="block">{line.note}</span> : null}
                          </>
                        ) : undefined
                      }
                      controlWidth="auto"
                    >
                      {line.id === ANTIGRAVITY_ID && (signOutAntigravity || turnOffAntigravity) ? (
                        <span className="flex flex-wrap items-center gap-2">
                          {signOutAntigravity ? (
                            <Button variant="outline" size="sm" disabled={busy} onClick={signOutAntigravity}>
                              Sign out
                            </Button>
                          ) : null}
                          {turnOffAntigravity ? (
                            <Button variant="outline" size="sm" disabled={busy} onClick={turnOffAntigravity}>
                              Turn off
                            </Button>
                          ) : null}
                        </span>
                      ) : null}
                    </SettingsRow>
                  );
                })}
                <SettingsRow label="If this computer sleeps">
                  <Select value={macRuns.whenAway} onValueChange={(value) => value && setWhenAway(value as WhenAway)}>
                    <SelectTrigger aria-label="If this computer sleeps" className="w-full">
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
                </SettingsRow>
                {macRuns.keepAwake ? <KeepAwakeControl value={macRuns.keepAwake} keepingAwake={macRuns.keepingAwake === true} onChange={setKeepAwake} /> : null}
              </>
            ) : null}
          </div>
        ) : null}
        {problem ? (
          <CardStrip role="alert" tone="red" icon={Alert02Icon}>
            {problem}
          </CardStrip>
        ) : null}
      </SettingsCard>
    </section>
  );
}
