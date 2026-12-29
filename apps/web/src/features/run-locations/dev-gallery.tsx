import { useState, type ReactNode } from "react";
import { Toaster } from "@otterflo/ui/components/sonner";
import type { MacRuns } from "@/features/desktop/bridge";
import { MacRunsCard } from "@/features/desktop/mac-runs-card";
import type { Runner } from "@/features/runners/types";
import { SettingsCard } from "@/features/settings/settings-page";
import { KeepAwakeControl } from "./keep-awake";
import { AUTO, PlaceList } from "./place-picker";
import { RunPlaceNoteView } from "./run-place-rows";
import { RunnerHealthRow } from "./run-order-page";
import type { KeepAwake, Place, RunLocationFields } from "./types";

/*
 * Development only (`/dev/run-locations`): run locations' pieces in every state, with made-up
 * data, for review and screenshots. The pages themselves run against the API.
 */

const place = (where: string, kind: Place["kind"], name: string, state: Place["state"], billing: Place["billing"], reason: string | null = null): Place => ({
  where,
  kind,
  name,
  billing,
  state,
  agents: ["claude-code"],
  reason,
});
const PLAN = { model: "plan", compute: "own" } as const;
const KEYS = { model: "keys", compute: "own" } as const;
const TIME = { model: "keys", compute: "otterflo" } as const;

const EVERY_STATE: Place[] = [
  place("mac:1", "mac", "Alex's MacBook Pro", "asleep", PLAN, "Alex's MacBook Pro is asleep."),
  place("server:2", "server", "alex-server", "ready", PLAN),
  place("server:3", "server", "alex-gpu", "signed_out", PLAN, "Claude Code on alex-gpu isn't signed in. Run `sudo otterflo-runner sign-in claude` there."),
  place("runner:4", "runner", "Acme build box", "busy", KEYS),
  place("runner:5", "runner", "Acme staging", "offline", KEYS, "Acme staging is offline."),
  place("mac:6", "mac", "Alex's Mac mini", "off", PLAN, "Acme doesn't allow runs on people's own Macs."),
  place("cloud", "cloud", "Otterflo cloud", "ready", TIME),
];
const ORDER = EVERY_STATE.filter((one) => ["mac:1", "server:2", "cloud"].includes(one.where));
const UNAVAILABLE_CLOUD = place("cloud", "cloud", "Otterflo cloud", "unavailable", KEYS, "Codex can't start in Otterflo cloud right now.");

const LOCATION = {
  server: { where: "server:2", name: "alex-server", kind: "server" as const, billing: PLAN },
  cloud: { where: "cloud", name: "Otterflo cloud", kind: "cloud" as const, billing: KEYS },
};
const FROM_MAC = { where: "mac:1", name: "Alex's MacBook Pro" };
const AT = "2026-11-28T14:02:00Z";
const NOTES: Array<{ title: string; fields: RunLocationFields; mine: boolean }> = [
  { title: "Rerouted, same billing", mine: true, fields: { location: LOCATION.server, fallback: { from: FROM_MAC, reason: "asleep", billingChanged: false, allowedBy: null, at: AT } } },
  { title: "Rerouted, allowed to cost", mine: true, fields: { location: LOCATION.cloud, fallback: { from: FROM_MAC, reason: "asleep", billingChanged: true, allowedBy: "setting", at: AT } } },
  {
    title: "Waiting, it would cost",
    mine: true,
    fields: { waiting: { for: FROM_MAC, since: AT, reason: "asleep", offers: [{ where: "cloud", name: "Otterflo cloud", billing: KEYS, costs: true }] } },
  },
  { title: "Waiting, nothing to offer", mine: true, fields: { waiting: { for: FROM_MAC, since: AT, reason: "offline", offers: [] } } },
  { title: "Moved while working", mine: true, fields: { location: LOCATION.server, fallback: { from: FROM_MAC, reason: "moved", billingChanged: false, allowedBy: null, at: AT } } },
  { title: "A teammate sees a reroute", mine: false, fields: { location: LOCATION.server, fallback: { from: FROM_MAC, reason: "asleep", billingChanged: false, allowedBy: null, at: AT } } },
  { title: "A teammate sees a move", mine: false, fields: { location: LOCATION.cloud, fallback: { from: FROM_MAC, reason: "moved", billingChanged: true, allowedBy: "person", at: AT } } },
];

const runner = (overrides: Partial<Runner>): Runner => ({
  id: "r1",
  workspaceId: "w",
  name: "Acme build box",
  tokenStart: "ofrn_a1B2c3D",
  status: "online",
  lastSeenAt: AT,
  version: "0.4.0",
  serves: { agents: ["claude-code"], models: ["anthropic"], sandbox: true, sources: [] },
  activeRuns: 0,
  createdBy: null,
  createdAt: AT,
  kind: "workspace",
  members: true,
  needsUpdate: false,
  health: { docker: "ok", runtime: "runsc", view: "fuse", sessions: true, diskFreeMb: 40_960, memoryFreeMb: 6_000, images: { "claude-code": "ready" } },
  ...overrides,
});
const RUNNERS: Runner[] = [
  runner({}),
  runner({ id: "r2", name: "Acme staging", needsUpdate: true, version: "0.3.2" }),
  runner({ id: "r3", name: "alex-server", kind: "server", health: { docker: "down", runtime: "runc", view: "copy", sessions: true, diskFreeMb: 9_000, memoryFreeMb: 900, images: {} } }),
  runner({ id: "r4", name: "alex-gpu", kind: "server", status: "offline", health: { docker: "ok", runtime: "runc", view: "copy", sessions: false, diskFreeMb: 50_000, memoryFreeMb: 30_000, images: { codex: "missing" } } }),
  runner({ id: "r5", name: "sam-server", kind: "server", status: "offline", lastSeenAt: null, version: null, health: null }),
];

const MAC: MacRuns = {
  on: true,
  runnerId: "mac-1",
  name: "Alex's MacBook Pro",
  whenAway: "ask",
  keepAwake: "running_on_power",
  keepingAwake: true,
  state: "online",
  message: null,
  claudeCode: { installed: true, version: "2.1.323", adapter: true, plan: "max", email: "alex@acme.example", limits: [] },
  agents: [
    {
      id: "claude-code",
      name: "Claude Code",
      installed: true,
      version: "2.1.323",
      adapter: true,
      plan: "max",
      email: "alex@acme.example",
      method: "claude.ai",
      ready: true,
      note: null,
      limits: [],
      install: { state: "idle", message: null, version: "0.109.1", update: false },
    },
  ],
  runs: 1,
};

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Picker({ places, order, initial, id, title, harness = "claude-code" }: { places: Place[]; order: Place[]; initial: string; id: string; title: string; harness?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Section id={id} title={title}>
      <div className="w-[340px] rounded-lg border border-line-raised bg-popover p-1 shadow-sm">
        <PlaceList places={places} order={order} value={value} onChange={setValue} workspaceName="Acme" harness={harness} />
      </div>
    </Section>
  );
}

function KeepAwakeDemo({ initial, keeping, id, title }: { initial: KeepAwake; keeping: boolean; id: string; title: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Section id={id} title={title}>
      <SettingsCard>
        <KeepAwakeControl value={value} keepingAwake={keeping} next="alex-server" onChange={setValue} />
      </SettingsCard>
    </Section>
  );
}

export function RunLocationsGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <Toaster />
      <div className="mx-auto flex max-w-[960px] flex-col gap-6">
        <h1 className="text-lg font-semibold">Run locations: every state</h1>
        <div className="grid grid-cols-2 gap-6">
          <Picker id="picker-automatic" title="The picker: Automatic, and every state" places={EVERY_STATE} order={ORDER} initial={AUTO} />
          <Picker id="picker-named" title="The picker: a place picked by name" places={EVERY_STATE} order={ORDER} initial="server:2" />
          <Picker
            id="picker-cloud-unavailable"
            title="The picker: Codex, which the cloud can't run yet"
            places={[place("mac:1", "mac", "Alex's MacBook Pro", "ready", PLAN), UNAVAILABLE_CLOUD]}
            order={[place("mac:1", "mac", "Alex's MacBook Pro", "ready", PLAN), UNAVAILABLE_CLOUD]}
            initial={AUTO}
            harness="codex"
          />
          <Picker id="picker-cloud-only" title="The picker: Otterflo cloud only" places={[place("cloud", "cloud", "Otterflo cloud", "ready", KEYS)]} order={[place("cloud", "cloud", "Otterflo cloud", "ready", KEYS)]} initial={AUTO} />
        </div>
        <Section id="run-notes" title="A run's note about its place">
          <div className="flex flex-col gap-3">
            {NOTES.map((note) => (
              <div key={note.title} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{note.title}</span>
                <RunPlaceNoteView fields={note.fields} mine={note.mine} workspaceName="Acme" agentName="Claude Code" harness="claude-code" className="max-w-[640px]" />
              </div>
            ))}
          </div>
        </Section>
        <Section id="runner-rows" title="Servers: online, update needed, Docker down, an image missing, waiting for its code">
          <div className="flex flex-col rounded-xl border border-border">
            {RUNNERS.map((one) => (
              <RunnerHealthRow key={one.id} runner={one} />
            ))}
          </div>
        </Section>
        <div className="grid grid-cols-3 gap-6">
          <KeepAwakeDemo id="keep-awake-held" title="Keep awake, held now" initial="running_on_power" keeping />
          <KeepAwakeDemo id="keep-awake-battery" title="Keep awake, on battery too" initial="running" keeping={false} />
          <KeepAwakeDemo id="keep-awake-never" title="Keep awake, never" initial="never" keeping={false} />
        </div>
        <Section id="mac-card" title="This computer's card, with keep awake (its controls work in the app)">
          <MacRunsCard macRuns={MAC} workspaceId="w" userId="u" device="Alex's MacBook Pro" />
        </Section>
      </div>
    </div>
  );
}
