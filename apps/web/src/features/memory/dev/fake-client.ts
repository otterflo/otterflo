/*
 * A local stand-in for the API's memory routes (contracts/memory.md, "REST"), for development and
 * the screens' tests until the memory stream's routes land. It holds Acme Studio's memories (the
 * demo's: Fernway's launch day moved from December 15 to 29, Coppervale's captions in sentence
 * case, Dana's Tuesday reviews, Alex's Friday drafts) in this tab's memory and answers the routes
 * as the contract says, Undo and Past included. The teamspaces are the workspace's real ones,
 * matched by name, so the Guide's cards line up. Remove it, or keep it for galleries only, once
 * the routes are in.
 */
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import type { Me, Team } from "@/lib/api/types";
import type { MemoryClient, ShareResult } from "../api";
import type {
  ForgottenMemory,
  Memory,
  MemoryKind,
  MemoryNote,
  MemoryPart,
  MemoryScope,
  MemorySettings,
  MemorySource,
  MemorySuggestion,
  MemoryTarget,
  Named,
  RecentMemory,
} from "../types";

interface Line {
  id: string;
  text: string;
  kind: MemoryKind;
  since: string;
  until?: string;
  source: MemorySource | null;
  confirmedBy: { userId: string; name: string }[];
  addedBy: Memory["addedBy"];
  savedAt?: string;
  replaces?: string;
  replacedText?: string;
  shareTo?: Memory["shareTo"];
  hidden?: boolean;
  forgottenAt?: string;
}

interface File {
  key: string;
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  path: string;
  version: number;
  current: Line[];
  past: Line[];
  forgotten: Line[];
}

interface World {
  me: Me["user"];
  files: File[];
  suggestions: MemorySuggestion[];
  settings: MemorySettings;
  notes: Map<string, MemoryNote[]>;
}

const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
let counter = 0;
const newId = () => `m_${Date.now().toString(32).slice(-6)}${(counter++).toString(32).padStart(4, "0")}`;
const wait = <T>(value: T, ms = 120): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

const sam = { userId: "u_sam", name: "Sam Taylor" };
const dana = { userId: "u_dana", name: "Dana Brooks" };
const jordan = { userId: "u_jordan", name: "Jordan Carter" };
const casey = { userId: "u_casey", name: "Casey Foster" };
const otterflo = (name: string) => ({ userId: null, name, agent: { id: "otterflo", name: "Otterflo" } });
const person = (who: { userId: string; name: string }) => ({ userId: who.userId, name: who.name, agent: null });

const chat = (title: string): MemorySource => ({ type: "chat", id: `chat-${title}`, title, url: "#", open: true });
const file = (title: string): MemorySource => ({ type: "file", id: `file-${title}`, title, url: "#", open: true });
const task = (title: string): MemorySource => ({ type: "task", id: title, title, url: "#", open: true });
const run = (title: string): MemorySource => ({ type: "run", id: `run-${title}`, title, url: "#", open: true });
const comment = (title: string): MemorySource => ({ type: "comment", id: `comment-${title}`, title, url: "#", open: true });
const typed = (who: { userId: string; name: string }): MemorySource => ({ type: "person", id: who.userId, title: `Added by ${who.name}`, open: true });

function teamNamed(teams: readonly Team[], name: string): Named {
  const team = teams.find((item) => item.name.toLowerCase() === name.toLowerCase());
  return team ? { id: team.id, name: team.name } : { id: `team-${name}`, name };
}

function seed(me: Me["user"], teams: readonly Team[]): World {
  const self = { userId: me.id, name: me.name };
  const first = me.name.split(/\s+/)[0] || me.name;
  const fernway = teamNamed(teams, "Fernway");
  const coppervale = teamNamed(teams, "Coppervale");
  const hearth = teamNamed(teams, "Hearth & Co.");
  const general = teamNamed(teams, "General");
  const sales = teamNamed(teams, "Sales");
  const spring: Named = { id: "project-spring-launch", name: "Spring launch" };
  const fileOf = (key: string, scope: MemoryScope, team: Named | null, project: Named | null, path: string, current: Line[], past: Line[] = [], forgotten: Line[] = []): File => ({
    key,
    scope,
    team,
    project,
    path,
    version: 4,
    current,
    past,
    forgotten,
  });
  return {
    me,
    files: [
      fileOf("workspace", "workspace", null, null, "/MEMORY.md", [
        { id: "m_1r4v6n8c2t", text: "Acme Studio invoices client work on the 1st of each month.", kind: "routine", since: "2026-10-03", source: typed(dana), confirmedBy: [dana], addedBy: person(dana) },
        { id: "m_2d5k8a1qwe", text: "Dana Brooks reviews client copy on Tuesdays.", kind: "routine", since: "2026-11-09", source: chat("Weekly studio status"), confirmedBy: [dana], addedBy: otterflo(me.name) },
        { id: "m_3x9b2c7kfa", text: "Client calls happen on Tuesdays and Thursdays.", kind: "routine", since: "2026-11-04", source: chat("Weekly studio status"), confirmedBy: [self], addedBy: otterflo(me.name) },
      ], [
        { id: "m_0p2n4r6t8v", text: "Acme Studio invoiced client work on the 15th.", kind: "routine", since: "2026-06-01", until: "2026-10-03", source: typed(sam), confirmedBy: [sam], addedBy: person(sam) },
      ]),
      fileOf("general", "team", general, null, `/${general.name}/MEMORY.md`, [
        { id: "m_4g7h2j9k3m", text: "The office is closed Dec 24 to Jan 1.", kind: "date", since: "2026-12-01", source: typed(dana), confirmedBy: [dana], addedBy: person(dana) },
      ]),
      fileOf("coppervale", "team", coppervale, null, `/${coppervale.name}/MEMORY.md`, [
        { id: "m_5c1v8b3n6q", text: "Captions use sentence case, never Title Case.", kind: "preference", since: "2026-11-18", source: comment("Casey Foster's comment on COPV-3"), confirmedBy: [sam], addedBy: otterflo(casey.name) },
        { id: "m_6p4y7t2w9e", text: "The product is “Coppervale Pay”, never “CV Pay”.", kind: "fact", since: "2026-11-12", source: chat("Landing page copy"), confirmedBy: [casey], addedBy: otterflo(casey.name) },
        { id: "m_7f3s8d1g4h", text: "Coppervale's fiscal year starts in April.", kind: "fact", since: today(), source: file("Q1 pitch notes.md"), confirmedBy: [], addedBy: otterflo(me.name), savedAt: hoursAgo(5) },
      ]),
      fileOf("fernway", "team", fernway, null, `/${fernway.name}/MEMORY.md`, [
        { id: "m_7q2x9k4d1w", text: "Launch day is December 29, 2026.", kind: "date", since: daysAgo(0), source: run("Claude Code's run on FERN-2"), confirmedBy: [], addedBy: otterflo(me.name), savedAt: hoursAgo(1), replaces: "m_9d1x7e4t2b", replacedText: "Launch day is December 15, 2026." },
        { id: "m_8f3k2q9x0a", text: "Jordan Carter signs off on every trail photo.", kind: "routine", since: today(), source: chat("Fernway trail report ideas"), confirmedBy: [], addedBy: otterflo(jordan.name), savedAt: hoursAgo(2) },
        { id: "m_9a2s4d6f8g", text: "Photo credits always name the photographer.", kind: "preference", since: "2026-11-20", source: file("Launch plan.md"), confirmedBy: [dana], addedBy: otterflo(dana.name) },
      ], [
        { id: "m_9d1x7e4t2b", text: "Launch day is December 15, 2026.", kind: "date", since: "2026-11-02", until: today(), source: file("Launch plan.md"), confirmedBy: [sam], addedBy: person(sam) },
      ], [
        { id: "m_1z3x5c7v9b", text: "Trail photos go out on Mondays.", kind: "routine", since: "2026-11-11", source: chat("Fernway trail report ideas"), confirmedBy: [], addedBy: otterflo(jordan.name), forgottenAt: hoursAgo(30) },
      ]),
      fileOf("spring", "project", fernway, spring, `/${fernway.name}/Projects/Spring launch/MEMORY.md`, [
        { id: "m_2c7w5n1r8e", text: "Jordan Carter approves anything public before it goes out.", kind: "decision", since: "2026-11-04", source: task("FERN-8"), confirmedBy: [jordan], addedBy: otterflo(jordan.name) },
      ]),
      fileOf("hearth", "team", hearth, null, `/${hearth.name}/MEMORY.md`, [
        { id: "m_3h5j7k9l2z", text: "The holiday drop goes live December 12.", kind: "date", since: "2026-11-30", source: chat("Holiday drop captions"), confirmedBy: [sam], addedBy: otterflo(sam.name) },
      ]),
      fileOf("sales", "team", sales, null, `/${sales.name}/MEMORY.md`, [
        { id: "m_4k6m8n2b4v", text: "Follow up three days after a demo.", kind: "routine", since: "2026-11-06", source: typed(sam), confirmedBy: [sam], addedBy: person(sam) },
      ]),
      fileOf("personal", "personal", null, null, "/Private/MEMORY.md", [
        { id: "m_5b7n9m1q3w", text: `${first} reviews drafts on Fridays.`, kind: "routine", since: today(), source: chat("Spring launch emails"), confirmedBy: [], addedBy: otterflo(me.name), savedAt: hoursAgo(3) },
        { id: "m_4hd8s0v3ka", text: `${first} wants weekly updates as three bullets, no tables.`, kind: "preference", since: "2026-12-02", source: chat("Weekly client report"), confirmedBy: [self], addedBy: otterflo(me.name) },
        { id: "m_0b6t2r9wqm", text: "Hearth & Co. wants the holiday drop's emails sent before 9 a.m. Eastern.", kind: "decision", since: "2026-12-07", source: chat("Holiday drop timing"), confirmedBy: [], addedBy: otterflo(me.name), shareTo: { scope: "team", team: hearth } },
        { id: "m_5nx1c7h2pe", text: `${first} keeps Thursday afternoons free for focus.`, kind: "routine", since: "2026-11-24", source: run("A step only you can open"), confirmedBy: [], addedBy: otterflo(me.name), hidden: true },
      ]),
    ],
    suggestions: [
      {
        id: "s_hearth_1",
        kind: "memory_suggestion",
        scope: "team",
        team: hearth,
        project: null,
        text: "Holiday drop emails go out before 9 a.m. Eastern.",
        factKind: "decision",
        since: today(),
        replaces: null,
        source: { type: "run", id: "run-hrth-6", title: "HRTH-6 · Alex Morgan's run", url: "#", open: true },
        asker: { person: { userId: me.id, name: me.name }, agent: { id: "otterflo", name: "Otterflo" }, runId: "run-hrth-6" },
        from: "extraction",
        status: "pending",
        decidedBy: null,
        memoryId: null,
        createdAt: hoursAgo(4),
        expiresAt: new Date(Date.now() + 14 * DAY).toISOString(),
        handledAt: null,
      },
    ],
    settings: {
      enabled: true,
      learn: true,
      workspaceMode: "auto",
      teams: teams.map((team) => ({ teamId: team.id, name: team.name, mode: team.name === "Hearth & Co." ? "ask" : "auto" })),
      me: { learnAboutMe: true },
      model: true,
    },
    notes: new Map(),
  };
}

function toMemory(world: World, file: File, line: Line, section: "current" | "past"): Memory {
  const personal = file.scope === "personal";
  return {
    id: line.id,
    text: line.text,
    kind: line.kind,
    scope: file.scope,
    team: file.team,
    project: file.project,
    path: file.path,
    section,
    since: line.since,
    until: line.until ?? null,
    source: line.source,
    confirmedBy: line.confirmedBy,
    addedBy: line.addedBy,
    savedAt: line.savedAt ?? null,
    replaces: line.replaces ?? null,
    ...(personal ? { shareTo: line.shareTo ?? null, hidden: line.hidden ?? false } : {}),
    secret: false,
    url: `#memory-${line.id}`,
    canEdit: true,
    canUndo: true,
  };
}

function partOf(world: World, file: File, past: boolean): MemoryPart {
  return {
    scope: file.scope,
    team: file.team,
    project: file.project,
    path: file.path,
    nodeId: file.scope === "workspace" ? null : `node-${file.key}`,
    version: file.version,
    canEdit: true,
    facts: file.current.map((line) => toMemory(world, file, line, "current")),
    past: past ? file.past.map((line) => toMemory(world, file, line, "past")) : [],
    pastCount: file.past.length,
    limits: { facts: file.scope === "workspace" ? 100 : 150, past: 300, bytes: 65536 },
    problem: null,
  };
}

function find(world: World, memoryId: string): { file: File; line: Line; section: "current" | "past" | "forgotten" } {
  for (const file of world.files) {
    for (const section of ["current", "past", "forgotten"] as const) {
      const line = file[section].find((item) => item.id === memoryId);
      if (line) return { file, line, section };
    }
  }
  throw new ApiError("api", 404, "not_found", "That memory isn't there any more.");
}

function fileFor(world: World, target: MemoryTarget): File {
  const match = world.files.find((file) =>
    target.scope === "workspace" || target.scope === "personal"
      ? file.scope === target.scope
      : target.scope === "project"
        ? file.project?.id === target.projectId
        : file.scope === "team" && file.team?.id === target.teamId,
  );
  if (match) return match;
  throw new ApiError("api", 404, "not_found", "There's no memory file there.");
}

const take = (list: Line[], id: string) => {
  const index = list.findIndex((line) => line.id === id);
  return index === -1 ? null : list.splice(index, 1)[0]!;
};

let world: Promise<World> | null = null;

function load(workspaceId: string): Promise<World> {
  world ??= Promise.all([api.me(), api.listTeams(workspaceId).catch(() => [] as Team[])]).then(([me, teams]) => seed(me.user, teams));
  return world;
}

/** Notes for a chat: what the chat's last run saved, as the demo tells it. */
function notesFor(state: World, chatId: string): MemoryNote[] {
  let notes = state.notes.get(chatId);
  if (!notes) {
    const fernway = state.files.find((file) => file.key === "fernway")!;
    const personal = state.files.find((file) => file.key === "personal")!;
    const launch = fernway.current.find((line) => line.id === "m_7q2x9k4d1w");
    const fridays = personal.current.find((line) => line.id === "m_5b7n9m1q3w");
    const made: MemoryNote[] = [];
    if (fridays) {
      made.push({ id: `n-${chatId}-1`, at: new Date(Date.now() - 60_000).toISOString(), action: "saved", scope: "personal", team: null, project: null, memory: toMemory(state, personal, fridays, "current"), suggestion: null, text: fridays.text, replacedText: null, runId: null, undone: false });
    }
    if (launch) {
      made.push({ id: `n-${chatId}-2`, at: new Date(Date.now() - 50_000).toISOString(), action: "replaced", scope: "team", team: fernway.team, project: null, memory: toMemory(state, fernway, launch, "current"), suggestion: null, text: launch.text, replacedText: launch.replacedText ?? null, runId: null, undone: false });
    }
    notes = made;
    state.notes.set(chatId, notes);
  }
  return notes;
}

function markUndone(state: World, memoryId: string, undone: boolean) {
  for (const notes of state.notes.values()) for (const note of notes) if (note.memory?.id === memoryId) note.undone = undone;
}

let client: MemoryClient | null = null;

/** The fake, one per tab, so changes stay while the page is open. */
export function fakeMemoryClient(): MemoryClient {
  client ??= createFakeMemoryClient(load);
  return client;
}

/** A fresh fake over a given world (tests pass their own). */
export function createFakeMemoryClient(loadWorld: (workspaceId: string) => Promise<World>): MemoryClient {
  return {
    async parts(w, filter = {}) {
      const state = await loadWorld(w);
      const q = filter.q?.toLowerCase().trim();
      const parts = state.files
        .filter((file) => !filter.scope || file.scope === filter.scope)
        .filter((file) => !filter.teamId || file.team?.id === filter.teamId)
        .filter((file) => !filter.projectId || file.project?.id === filter.projectId)
        .map((file) => partOf(state, file, filter.past ?? false))
        .map((part) => (q ? { ...part, facts: part.facts.filter((fact) => fact.text.toLowerCase().includes(q)) } : part));
      return wait({ parts });
    },
    async get(w, memoryId) {
      const state = await loadWorld(w);
      const found = find(state, memoryId);
      return wait(toMemory(state, found.file, found.line, found.section === "past" ? "past" : "current"));
    },
    async add(w, input) {
      const state = await loadWorld(w);
      const target = fileFor(state, input);
      const line: Line = { id: newId(), text: input.text.trim(), kind: input.kind ?? "fact", since: input.since ?? today(), source: typed({ userId: state.me.id, name: state.me.name }), confirmedBy: [{ userId: state.me.id, name: state.me.name }], addedBy: person({ userId: state.me.id, name: state.me.name }) };
      if (input.replaces) {
        const old = take(target.current, input.replaces);
        if (old) target.past.unshift({ ...old, until: line.since });
        line.replaces = input.replaces;
      }
      target.current.push(line);
      target.version += 1;
      return wait(toMemory(state, target, line, "current"));
    },
    async edit(w, memoryId, input) {
      const state = await loadWorld(w);
      const { file: target, line } = find(state, memoryId);
      const me = { userId: state.me.id, name: state.me.name };
      const confirmed = line.confirmedBy.some((who) => who.userId === me.userId) ? line.confirmedBy : [...line.confirmedBy, me];
      if (input.changed && input.text !== undefined && input.text !== line.text) {
        const index = target.current.indexOf(line);
        target.current.splice(index, 1);
        target.past.unshift({ ...line, until: today() });
        const next: Line = { ...line, id: newId(), text: input.text, since: input.since ?? today(), replaces: line.id, replacedText: line.text, confirmedBy: [me], savedAt: undefined };
        target.current.splice(index, 0, next);
        target.version += 1;
        return wait(toMemory(state, target, next, "current"));
      }
      Object.assign(line, { text: input.text ?? line.text, kind: input.kind ?? line.kind, since: input.since ?? line.since, confirmedBy: confirmed });
      target.version += 1;
      return wait(toMemory(state, target, line, "current"));
    },
    async recent(w) {
      const state = await loadWorld(w);
      const items: RecentMemory[] = state.files.flatMap((file) =>
        file.current
          .filter((line) => line.savedAt && line.confirmedBy.length === 0 && Date.now() - Date.parse(line.savedAt) < 7 * DAY)
          .map((line) => ({
            memory: toMemory(state, file, line, "current"),
            savedAt: line.savedAt!,
            where: { chatId: null, taskId: null, runId: null },
            action: line.replaces ? ("replaced" as const) : ("saved" as const),
            replacedText: line.replacedText ?? null,
          })),
      );
      items.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
      return wait({ items });
    },
    async forget(w, memoryId) {
      const state = await loadWorld(w);
      const { file: target, line, section } = find(state, memoryId);
      if (section === "forgotten") return wait({ id: memoryId, forgottenAt: line.forgottenAt!, restoreUntil: new Date(Date.parse(line.forgottenAt!) + 30 * DAY).toISOString() });
      take(target[section], memoryId);
      // Undo of a save that replaced a fact brings that fact back from Past.
      if (line.replaces && line.savedAt) {
        const old = take(target.past, line.replaces);
        if (old) target.current.push({ ...old, until: undefined });
      }
      line.forgottenAt = new Date().toISOString();
      target.forgotten.unshift(line);
      target.version += 1;
      markUndone(state, memoryId, true);
      return wait({ id: memoryId, forgottenAt: line.forgottenAt, restoreUntil: new Date(Date.now() + 30 * DAY).toISOString() });
    },
    async keep(w, memoryId) {
      const state = await loadWorld(w);
      const { file: target, line } = find(state, memoryId);
      if (!line.confirmedBy.some((who) => who.userId === state.me.id)) line.confirmedBy.push({ userId: state.me.id, name: state.me.name });
      return wait(toMemory(state, target, line, "current"));
    },
    async restore(w, memoryId) {
      const state = await loadWorld(w);
      const { file: target, line, section } = find(state, memoryId);
      if (section === "forgotten") {
        take(target.forgotten, memoryId);
        delete line.forgottenAt;
        if (line.until) target.past.unshift(line);
        else {
          if (line.replaces) {
            const old = take(target.current, line.replaces);
            if (old) target.past.unshift({ ...old, until: today() });
          }
          target.current.push(line);
        }
        markUndone(state, memoryId, false);
      } else if (section === "past") {
        take(target.past, memoryId);
        const replacing = target.current.find((item) => item.replaces === memoryId);
        if (replacing) {
          take(target.current, replacing.id);
          target.past.unshift({ ...replacing, until: today() });
        }
        target.current.push({ ...line, until: undefined });
      }
      target.version += 1;
      return wait(toMemory(state, target, line, line.until && section === "forgotten" ? "past" : "current"));
    },
    async share(w, memoryId, target) {
      const state = await loadWorld(w);
      const { file: from, line } = find(state, memoryId);
      if (line.hidden) {
        throw new ApiError("api", 400, "bad_request", "This came from something only you can see, so it stays yours. Add it in your own words if you want to.");
      }
      const goal = target ?? (line.shareTo ? { scope: line.shareTo.scope, teamId: line.shareTo.team?.id, projectId: line.shareTo.project?.id } : null);
      if (!goal) throw new ApiError("api", 400, "bad_request", "Pick where to share it.");
      const to = fileFor(state, goal);
      take(from.current, memoryId);
      const added: Line = { ...line, id: newId(), shareTo: undefined, confirmedBy: [{ userId: state.me.id, name: state.me.name }] };
      to.current.push(added);
      const result: ShareResult = { status: "added", memory: toMemory(state, to, added, "current") };
      return wait(result);
    },
    async forgotten(w) {
      const state = await loadWorld(w);
      const items: ForgottenMemory[] = state.files.flatMap((file) =>
        file.forgotten.map((line) => ({
          id: line.id,
          text: line.text,
          scope: file.scope,
          team: file.team,
          project: file.project,
          forgottenAt: line.forgottenAt!,
          forgottenBy: { userId: state.me.id, name: state.me.name },
          restoreUntil: new Date(Date.parse(line.forgottenAt!) + 30 * DAY).toISOString(),
        })),
      );
      return wait({ items });
    },
    async forgetAll(w, input) {
      const state = await loadWorld(w);
      const targets = input.scope === "workspace" && !input.teamId ? state.files.filter((file) => file.scope === "workspace") : [fileFor(state, input)];
      const count = targets.reduce((sum, file) => sum + file.current.length + file.past.length, 0);
      if (count !== input.count) throw new ApiError("api", 409, "conflict", "Something changed since you looked. Look again, then forget.");
      for (const file of targets) {
        const now = new Date().toISOString();
        file.forgotten.unshift(...[...file.current, ...file.past].map((line) => ({ ...line, forgottenAt: now })));
        file.current = [];
        file.past = [];
        file.version += 1;
      }
      return wait({ forgotten: count });
    },
    async suggestions(w) {
      const state = await loadWorld(w);
      return wait(state.suggestions.filter((item) => item.status === "pending"));
    },
    async suggest(w, input) {
      const state = await loadWorld(w);
      const team = input.teamId ? state.files.find((file) => file.team?.id === input.teamId)?.team ?? null : null;
      const suggestion: MemorySuggestion = {
        id: `s_${newId()}`,
        kind: "memory_suggestion",
        scope: input.scope === "personal" ? "workspace" : input.scope,
        team,
        project: null,
        text: input.text,
        factKind: "fact",
        since: today(),
        replaces: input.replaces ?? null,
        source: typed({ userId: state.me.id, name: state.me.name }),
        asker: { person: { userId: state.me.id, name: state.me.name }, agent: null, runId: null },
        from: "person",
        status: "pending",
        decidedBy: null,
        memoryId: null,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 14 * DAY).toISOString(),
        handledAt: null,
      };
      state.suggestions.unshift(suggestion);
      return wait(suggestion);
    },
    async addSuggestion(w, suggestionId, edits = {}) {
      const state = await loadWorld(w);
      const suggestion = state.suggestions.find((item) => item.id === suggestionId);
      if (!suggestion || suggestion.status !== "pending") throw new ApiError("api", 409, "conflict", "Someone answered it already.");
      const target = fileFor(state, { scope: suggestion.scope, teamId: suggestion.team?.id, projectId: suggestion.project?.id });
      const line: Line = { id: newId(), text: edits.text ?? suggestion.text, kind: suggestion.factKind, since: suggestion.since, source: suggestion.source, confirmedBy: [{ userId: state.me.id, name: state.me.name }], addedBy: person({ userId: state.me.id, name: state.me.name }) };
      target.current.push(line);
      Object.assign(suggestion, { status: "added", memoryId: line.id, decidedBy: { userId: state.me.id, name: state.me.name }, handledAt: new Date().toISOString() });
      return wait(toMemory(state, target, line, "current"));
    },
    async dismissSuggestion(w, suggestionId) {
      const state = await loadWorld(w);
      const suggestion = state.suggestions.find((item) => item.id === suggestionId);
      if (suggestion) Object.assign(suggestion, { status: "dismissed", handledAt: new Date().toISOString() });
      return wait(undefined);
    },
    async inbox(w) {
      const state = await loadWorld(w);
      return wait(state.suggestions.filter((item) => item.status === "pending"));
    },
    async settings(w) {
      return wait((await loadWorld(w)).settings);
    },
    async patchSettings(w, patch) {
      const state = await loadWorld(w);
      const settings = state.settings;
      if (patch.enabled !== undefined) settings.enabled = patch.enabled;
      if (patch.learn !== undefined) settings.learn = patch.learn;
      if (patch.workspaceMode) settings.workspaceMode = patch.workspaceMode;
      if (patch.me) settings.me = patch.me;
      for (const change of patch.teams ?? []) {
        const row = settings.teams.find((team) => team.teamId === change.teamId);
        if (row) row.mode = change.mode;
      }
      return wait(settings);
    },
    async workspaceFile(w) {
      const state = await loadWorld(w);
      const target = state.files.find((item) => item.scope === "workspace")!;
      return wait({ content: renderFile(target), version: target.version, updatedAt: hoursAgo(26), updatedBy: { userId: dana.userId, name: dana.name } });
    },
    async putWorkspaceFile(w, content, baseVersion) {
      const state = await loadWorld(w);
      const target = state.files.find((item) => item.scope === "workspace")!;
      if (baseVersion !== target.version) throw new ApiError("api", 409, "conflict", "Someone changed it while you edited.");
      target.version += 1;
      return wait({ content, version: target.version, updatedAt: new Date().toISOString(), updatedBy: { userId: state.me.id, name: state.me.name } });
    },
    async workspaceVersions() {
      return wait([]);
    },
    async restoreWorkspace(w) {
      return this.workspaceFile(w);
    },
    async chatNotes(chatId) {
      const state = await loadWorld("");
      return wait(notesFor(state, chatId));
    },
    async taskNotes(taskId, _workspaceId) {
      const state = await loadWorld("");
      return wait(notesFor(state, `task-${taskId}`));
    },
  };
}

/** A file's text as Otterflo writes it ("The MEMORY.md file"), for the For Agents view. */
export function renderFile(file: File): string {
  const line = (item: Line) => {
    const pairs = [`id=${item.id}`, `since=${item.since}`, item.until ? `until=${item.until}` : null, item.source?.type && item.source.id ? `source=${item.source.type}:${item.source.id}` : null, item.confirmedBy.length ? `confirmedBy=${item.confirmedBy.map((who) => `user:${who.userId}`).join(",")}` : null, `kind=${item.kind}`, item.replaces ? `replaces=${item.replaces}` : null]
      .filter(Boolean)
      .join(" ");
    return `- ${item.text} <!-- ${pairs} -->`;
  };
  const head = "# What Otterflo remembers\n\n<!-- otterflo:memory v1. One fact per line. Otterflo keeps the comment at the end of each line; change the words freely. Facts that changed move to Past. -->\n";
  const current = file.current.map(line).join("\n");
  const past = file.past.length ? `\n\n## Past\n\n${file.past.map(line).join("\n")}` : "";
  return `${head}\n${current}${past}\n`;
}

export type { World as FakeMemoryWorld };
/** The demo world over given people and teamspaces, for tests. */
export { seed as seedFakeMemory };
