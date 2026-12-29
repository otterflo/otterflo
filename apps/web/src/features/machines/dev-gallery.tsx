import type { ReactNode } from "react";
import { Toaster } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, AlertCircleIcon } from "@otterflo/ui/lib/icons";
import { AUTO, PlaceList } from "@/features/run-locations/place-picker";
import type { Place } from "@/features/run-locations/types";
import { MachineCard, MachineSetUp, type MachineActions } from "./machine-card";
import { planLimitLine } from "./plan-limit";
import { SignInTerminal, type TerminalLink } from "./sign-in-terminal";
import type { Machine, TerminalEvent } from "./types";

/*
 * Development only (`/dev/machines`): the cloud machine's card, its sign-in terminal, its place in
 * the picker and a plan-limit failure, in every state, with made-up data, for review and
 * screenshots. The pages themselves run against the API. No terminal here reaches a machine.
 */

const NOW = new Date();
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const ACCOUNT = { method: "claude.ai", email: "alex@acme.example", plan: "Max", loginExpiresAt: days(24) };

const machine = (overrides: Partial<Machine>): Machine => ({
  id: "m1",
  workspaceId: "w",
  person: { userId: "u", name: "Alex Morgan" },
  state: "paused",
  signIn: "signed_in",
  account: ACCOUNT,
  claudeCodeVersion: "2.1.330",
  runs: [],
  lastUsedAt: NOW.toISOString(),
  expiresAt: days(30),
  createdAt: days(-12),
  off: null,
  endedAt: null,
  endReason: null,
  ...overrides,
});

const STATES: Array<{ id: string; title: string; machine: Machine }> = [
  { id: "card-creating", title: "Setting up", machine: machine({ state: "creating", signIn: "signed_out", account: null, claudeCodeVersion: null }) },
  { id: "card-signed-out", title: "Ready, not signed in yet", machine: machine({ state: "ready", signIn: "signed_out", account: null }) },
  { id: "card-signing-in", title: "Signing in", machine: machine({ state: "ready", signIn: "signing_in", account: null }) },
  { id: "card-ready", title: "Ready, signed in", machine: machine({ state: "ready" }) },
  { id: "card-paused", title: "Paused between runs", machine: machine({}) },
  { id: "card-resuming", title: "Waking up for a run", machine: machine({ state: "resuming" }) },
  { id: "card-runs", title: "Two runs going (Sign out waits for them)", machine: machine({ state: "ready", runs: ["r1", "r2"] }) },
  { id: "card-expiring", title: "Claude's sign-in ends in 2 days", machine: machine({ account: { ...ACCOUNT, loginExpiresAt: days(2) } }) },
  {
    id: "card-off",
    title: "Off: the workspace turned Claude Code off",
    machine: machine({
      off: {
        reason: "workspace",
        since: days(-1),
        deletesAt: days(6),
        message: `Your cloud machine is off because this workspace turned Claude Code off. It's deleted on ${new Date(days(6)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} unless it's turned back on.`,
      },
    }),
  },
];

const GONE: Array<{ id: string; title: string; machine: Machine }> = [
  { id: "gone-expired", title: "Gone: 30 days without use", machine: machine({ state: "gone", signIn: "signed_out", account: null, endReason: "expired", endedAt: days(-2) }) },
  { id: "gone-forgotten", title: "Gone: forgotten", machine: machine({ state: "gone", signIn: "signed_out", account: null, endReason: "forgotten", endedAt: days(-1) }) },
  { id: "gone-turned-off", title: "Gone: off for 7 days", machine: machine({ state: "gone", signIn: "signed_out", account: null, endReason: "turned_off", endedAt: days(-1) }) },
];

const NOOP: MachineActions = { onSetUp: () => undefined, onSignIn: () => undefined, onSignOut: () => undefined, onForget: () => undefined, busy: null };

const ESC = "\u001b";
const LINK = "https://claude.ai/oauth/authorize?handle=example-not-a-real-handle";
const SCREEN = [
  `${ESC}[1mWelcome to Claude Code${ESC}[0m`,
  "",
  " Opening browser to sign in…",
  "",
  ` If the browser didn't open, visit: ${ESC}[4m${LINK}${ESC}[0m`,
  "",
  ` ${ESC}[2mPaste code here if prompted >${ESC}[0m `,
].join("\r\n");

const encode = (text: string) => new TextEncoder().encode(text);

/** A scripted terminal: Claude Code's sign-in screen, then, when `end` is given, how it ended. */
function scripted(end: Extract<TerminalEvent, { type: "ended" }> | null, after: string | null = null): TerminalLink {
  return {
    read: async (onEvent, signal) => {
      onEvent({ type: "output", bytes: encode(SCREEN) });
      if (after) onEvent({ type: "output", bytes: encode(after) });
      if (end) onEvent(end);
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    },
    type: async () => true,
    resize: async () => true,
    close: async () => true,
  };
}

const TERMINALS: Array<{ id: string; title: string; link: TerminalLink }> = [
  { id: "terminal-code", title: "Waiting for the code from claude.ai", link: scripted(null) },
  {
    id: "terminal-success",
    title: "Signed in",
    link: scripted({ type: "ended", reason: "exited", signIn: "signed_in", message: null }, "••••••••••\r\n\r\n Login successful. Press Enter to continue…\r\n"),
  },
  {
    id: "terminal-failed",
    title: "A wrong code",
    link: scripted({ type: "ended", reason: "exited", signIn: "signed_out", message: null }, "••••••••••\r\n\r\n OAuth error: Invalid code. Please make sure the full code was copied.\r\n"),
  },
  { id: "terminal-expired", title: "Closed after 10 minutes", link: scripted({ type: "ended", reason: "expired", signIn: "signed_out", message: null }) },
  { id: "terminal-closed", title: "Closed by the person", link: scripted({ type: "ended", reason: "closed", signIn: "signed_out", message: null }) },
  {
    id: "terminal-no-start",
    title: "The machine couldn't start it",
    link: scripted({ type: "ended", reason: "exited", signIn: "signed_out", message: "Your cloud machine was lost. Set it up again and sign in to Claude." }),
  },
];

const PLAN = { model: "plan", compute: "otterflo" } as const;
const MACHINE_PLACE = (state: Place["state"], reason: string | null = null): Place => ({
  where: "machine",
  kind: "machine",
  name: "Your cloud machine",
  billing: PLAN,
  state,
  agents: state === "ready" || state === "signed_out" ? ["claude-code"] : [],
  reason,
});
const CLOUD: Place = { where: "cloud", kind: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, state: "ready", agents: ["claude-code"], reason: null };

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Picker({ id, title, place, harness = "claude-code" }: { id: string; title: string; place: Place; harness?: string }) {
  return (
    <Section id={id} title={title}>
      <div className="w-[340px] rounded-lg border border-line-raised bg-popover p-1 shadow-sm">
        <PlaceList places={[place, CLOUD]} order={[place, CLOUD]} value={AUTO} onChange={() => undefined} workspaceName="Acme" harness={harness} />
      </div>
    </Section>
  );
}

export function MachinesGallery() {
  const resets = new Date(NOW.getTime() + 130 * 60_000).toISOString();
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <Toaster />
      <div className="mx-auto flex max-w-[960px] flex-col gap-6">
        <h1 className="text-lg font-semibold">Cloud machine: every state</h1>
        <Section id="card-none" title="No machine yet">
          <MachineSetUp gone={null} offered onSetUp={() => undefined} busy={false} />
        </Section>
        <Section id="card-unavailable" title="Set up refused: no runner can start Claude Code there">
          <MachineSetUp gone={null} offered onSetUp={() => undefined} busy={false} error="Claude Code can't run in a cloud machine on this server right now." />
        </Section>
        {STATES.map((one) => (
          <Section key={one.id} id={one.id} title={one.title}>
            <MachineCard machine={one.machine} actions={NOOP} now={NOW} />
          </Section>
        ))}
        {GONE.map((one) => (
          <Section key={one.id} id={one.id} title={one.title}>
            <MachineSetUp gone={one.machine} offered onSetUp={() => undefined} busy={false} />
          </Section>
        ))}
        {TERMINALS.map((one) => (
          <Section key={one.id} id={one.id} title={`Sign in to Claude: ${one.title}`}>
            <SignInTerminal link={one.link} expiresAt={new Date(NOW.getTime() + 9 * 60_000).toISOString()} onDone={() => undefined} />
          </Section>
        ))}
        <div className="grid grid-cols-2 gap-6">
          <Picker id="picker-ready" title="The picker: your cloud machine, signed in" place={MACHINE_PLACE("ready")} />
          <Picker id="picker-signed-out" title="The picker: signed out" place={MACHINE_PLACE("signed_out", "Sign in to Claude in your cloud machine first.")} />
          <Picker
            id="picker-other-agent"
            title="The picker: an agent other than Claude Code"
            harness="opencode"
            place={MACHINE_PLACE("unavailable", "Only Claude Code runs on your cloud machine, with your own Claude plan. Pick Claude Code, or run OpenCode in Otterflo cloud.")}
          />
          <Picker id="picker-off" title="The picker: off" place={MACHINE_PLACE("unavailable", STATES.find((one) => one.id === "card-off")!.machine.off!.message)} />
        </div>
        <Section id="run-plan-limit" title="A run that hit the plan's limit (the run card's line)">
          <div className="flex max-w-[640px] flex-col gap-1 rounded-lg border border-border px-3.5 py-3 text-sm">
            <span className="flex items-center gap-1.5">
              <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="size-4 text-destructive" />
              <span className="font-medium text-destructive">Claude Code stopped with an error.</span>
            </span>
            <span className="text-foreground">Your Claude plan's 5-hour limit ran out. It resets in 2 hours 10 minutes.</span>
            <span className="text-xs text-muted-foreground">{planLimitLine({ window: "five_hour", resetsAt: resets }, NOW)}</span>
            <span className="text-xs text-muted-foreground">{planLimitLine({ window: "seven_day", resetsAt: days(3) }, NOW)}</span>
          </div>
        </Section>
      </div>
    </div>
  );
}
