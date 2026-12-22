/*
 * A local stand-in for the API's skills routes (contracts/skills.md, "REST"), for development and
 * the screens' tests until the skills stream's routes land. It holds Acme Studio's skills (the
 * demo's: Launch email and App Store screenshots in Fernway, Invoice follow-up in Coppervale, My
 * weekly summary in the person's Private, and two of the workspace's) in this tab's memory, and
 * answers the routes as the contract says: making, editing, turning off, restoring, imports and
 * uploads. The teamspaces are the workspace's real ones, matched by name. Remove it, or keep it
 * for galleries only, once the routes are in.
 */
import { api } from "@/lib/api";
import type { Me, Team } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import type { SkillsClient } from "../api";
import { skillName } from "../model";
import { FAKE_CATALOG, FAKE_CATALOG_VERSION } from "./fake-catalog";
import type {
  Named,
  Skill,
  SkillChange,
  SkillDetail,
  SkillImport,
  SkillNote,
  SkillScope,
  SkillSettings,
  SkillTarget,
  SkillUse,
  SkillVersion,
} from "../types";

interface Stored {
  skill: Skill;
  instructions: string;
  frontMatter: Record<string, unknown>;
  versions: (SkillVersion & { description: string | null; instructions: string; title: string })[];
  uses: SkillUse[];
}

interface World {
  me: Me["user"];
  teams: Named[];
  skills: Stored[];
  changes: SkillChange[];
  imports: Map<string, SkillImport>;
  settings: SkillSettings;
  notes: Map<string, SkillNote[]>;
}

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
let counter = 0;
const uuid = () => {
  const hex = (Date.now().toString(16) + (counter++).toString(16).padStart(6, "0")).padStart(32, "0").slice(-32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
const wait = <T>(value: T, ms = 120): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));
const fail = (status: number, code: string, message: string) => new ApiError("api", status, code, message);

const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
const dana = { userId: "u_dana", name: "Dana Brooks", agent: null };

function teamNamed(teams: readonly Team[], name: string): Named {
  const team = teams.find((item) => item.name.toLowerCase() === name.toLowerCase());
  return team ? { id: team.id, name: team.name } : { id: `team-${name}`, name };
}

const LAUNCH_EMAIL = `# Fernway launch email

## Steps

1. Start from [template.md](template.md) and keep its three parts: the news, why it matters on the trail, one call to action.
2. Subject line under 45 characters, sentence case, no emoji. Write three and pick one.
3. Take the launch date from Fernway's memory, never from an older draft.
4. Forest green buttons, at most one orange accent.

## Before it goes out

- Go through [checklist.md](checklist.md), and say which items you checked.
- Every image has alt text that describes the trail, not the product.
- Jordan Carter signs off before anything is scheduled.
`;

function seed(me: Me["user"], teams: readonly Team[]): World {
  const fernway = teamNamed(teams, "Fernway");
  const coppervale = teamNamed(teams, "Coppervale");
  const first = me.name.split(/\s+/)[0] || me.name;
  const self = { userId: me.id, name: me.name, agent: null };
  const claudeFor = { userId: me.id, name: me.name, agent: { id: "claude-code", name: "Claude Code" } };
  const make = (input: {
    title: string;
    description: string | null;
    scope: SkillScope;
    team: Named | null;
    path: string;
    files?: { path: string; size: number }[];
    source: Skill["source"];
    used: number;
    lastUsedDays: number | null;
    instructions: string;
    state?: Skill["state"];
    scan?: Skill["scan"];
    droppedKeys?: string[];
    history?: { by: Skill["updatedBy"]; reason: string | null; daysAgo: number }[];
  }): Stored => {
    const id = uuid();
    const history = input.history ?? [{ by: input.source.by, reason: null, daysAgo: 14 }];
    const versions = history.map((entry, index) => ({ version: index + 1, at: ago(entry.daysAgo * DAY), by: entry.by, reason: entry.reason, description: input.description, instructions: input.instructions, title: input.title }));
    const latest = versions[versions.length - 1]!;
    return {
      skill: {
        id,
        title: input.title,
        name: skillName(input.title),
        description: input.description,
        scope: input.scope,
        team: input.team,
        project: null,
        path: input.path,
        state: input.state ?? "on",
        listed: Boolean(input.description),
        files: (input.files ?? []).map((item) => ({ ...item, nodeId: null })),
        droppedKeys: input.droppedKeys ?? [],
        source: input.source,
        scan: input.scan ?? { status: "passed", findings: [], at: latest.at },
        usedTimes: input.used,
        lastUsedAt: input.lastUsedDays === null ? null : ago(input.lastUsedDays * DAY),
        version: latest.version,
        updatedAt: latest.at,
        updatedBy: latest.by,
        url: "#",
        canEdit: true,
        problem: null,
      },
      instructions: input.instructions,
      frontMatter: { name: skillName(input.title), description: input.description },
      versions,
      uses: Array.from({ length: Math.min(input.used, 6) }, (_, index) => ({
        at: ago((input.lastUsedDays ?? 0) * DAY + index * 3 * DAY),
        person: index % 2 === 0 ? { userId: me.id, name: me.name } : { userId: sam.userId, name: sam.name },
        agent: index % 3 === 1 ? { id: "otterflo", name: "Otterflo" } : { id: "claude-code", name: "Claude Code" },
        via: index % 3 === 1 ? ("mcp" as const) : ("native" as const),
        run:
          index === 2
            ? null
            : { id: `run-${index}`, kind: index % 2 === 0 ? ("chat" as const) : ("task" as const), chatId: index % 2 === 0 ? `chat-${index}` : null, taskId: index % 2 === 0 ? null : `FERN-${4 + index}`, status: "done", title: ["Spring launch emails", "FERN-5", "", "Countdown email, 2 weeks out", "FERN-9", "Trail Club newsletter"][index] ?? null },
      })),
    };
  };
  const skills = [
    make({
      title: "Client status update",
      description: "Use this when writing the weekly status for any client.",
      scope: "workspace",
      team: null,
      path: "/Skills/Client status update",
      source: { kind: "person", by: sam, importedFrom: null, at: ago(30 * DAY) },
      used: 31,
      lastUsedDays: 1,
      instructions: "# Client status update\n\n1. Numbers first, then what changed, then what's next.\n2. Three short sections, no tables.\n3. Link every file you mention.\n",
    }),
    make({
      title: "Proposal first draft",
      description: "Use this when a new client asks for a proposal or a quote.",
      scope: "workspace",
      team: null,
      path: "/Skills/Proposal first draft",
      files: [{ path: "proposal-template.md", size: 2210 }],
      source: { kind: "person", by: dana, importedFrom: null, at: ago(40 * DAY) },
      used: 6,
      lastUsedDays: 14,
      instructions: "# Proposal first draft\n\n1. Start from proposal-template.md.\n2. Scope, timeline, price: in that order.\n3. Never promise a discount without Sam.\n",
    }),
    make({
      title: "Launch email",
      description: "Use this when writing a launch email for Fernway: the announcement, the countdown, or the day-of email.",
      scope: "team",
      team: fernway,
      path: `/${fernway.name}/Skills/Launch email`,
      files: [
        { path: "template.md", size: 1840 },
        { path: "checklist.md", size: 612 },
      ],
      source: { kind: "agent", by: { userId: sam.userId, name: sam.name, agent: { id: "otterflo", name: "Otterflo" } }, importedFrom: null, at: ago(14 * DAY) },
      used: 12,
      lastUsedDays: 2,
      instructions: LAUNCH_EMAIL,
      history: [
        { by: { userId: sam.userId, name: sam.name, agent: { id: "otterflo", name: "Otterflo" } }, reason: "Made from a chat: Spring launch emails", daysAgo: 14 },
        { by: sam, reason: "Shortened the subject line rule", daysAgo: 7 },
        { by: { userId: me.id, name: me.name, agent: { id: "otterflo", name: "Otterflo" } }, reason: "added an alt-text check", daysAgo: 0.1 },
      ],
    }),
    make({
      title: "App Store screenshots",
      description: "Use this when making App Store screenshots for the Fernway app.",
      scope: "team",
      team: fernway,
      path: `/${fernway.name}/Skills/App Store screenshots`,
      files: [{ path: "sizes.md", size: 420 }],
      source: { kind: "import", by: self, importedFrom: { kind: "github", repo: "acme-example/brand-skills", path: "app-store-screenshots", ref: "main", sha: "a1b2c3d", url: "https://github.com/acme-example/brand-skills" }, at: ago(9 * DAY) },
      used: 4,
      lastUsedDays: 7,
      instructions: "# App Store screenshots\n\n1. Six screens, in the order of sizes.md.\n2. One line of text on each, under 30 characters.\n3. Real trail photos only, never stock.\n",
      scan: { status: "warned", findings: [{ check: "network", severity: "warned", message: "Its script downloads the App Store's size guide.", path: "scripts/sizes.sh", line: 4 }], at: ago(9 * DAY) },
      droppedKeys: ["allowed-tools"],
    }),
    make({
      title: "Invoice follow-up",
      description: "Use this when a Coppervale invoice is 7 or more days late.",
      scope: "team",
      team: coppervale,
      path: `/${coppervale.name}/Skills/Invoice follow-up`,
      source: { kind: "person", by: dana, importedFrom: null, at: ago(20 * DAY) },
      used: 12,
      lastUsedDays: 2,
      instructions: "# Invoice follow-up\n\n1. Calm and clear about money. Real numbers only.\n2. Name the invoice, its amount and its due date.\n3. Offer a call; never threaten.\n",
    }),
    make({
      title: "My weekly summary",
      description: `Use this when ${first} asks what happened this week across his team folders.`,
      scope: "personal",
      team: null,
      path: "/Private/Skills/My weekly summary",
      source: { kind: "agent", by: claudeFor, importedFrom: null, at: ago(12 * DAY) },
      used: 9,
      lastUsedDays: 5,
      instructions: "# My weekly summary\n\n1. Three bullets at most, no tables.\n2. One line per team folder that changed.\n3. End with what waits on me.\n",
    }),
  ];
  const launch = skills.find((item) => item.skill.title === "Launch email")!;
  return {
    me,
    teams: teams.map((team) => ({ id: team.id, name: team.name })),
    skills,
    changes: [
      { skill: launch.skill, change: "improved", by: { userId: me.id, name: me.name, agent: { id: "otterflo", name: "Otterflo" } }, reason: "added an alt-text check", at: ago(2 * 3_600_000), canUndo: true, previousVersion: 2 },
    ],
    imports: new Map(),
    settings: { agentsSave: true, offerToSave: true, imports: { github: true, upload: true }, workspaceMode: "auto", teams: teams.map((team) => ({ teamId: team.id, name: team.name, mode: "auto" })) },
    notes: new Map(),
  };
}

let world: Promise<World> | null = null;

function load(workspaceId: string): Promise<World> {
  world ??= Promise.all([api.me(), api.listTeams(workspaceId).catch(() => [] as Team[])]).then(([me, teams]) => seed(me.user, teams));
  return world;
}

function find(state: World, skillId: string): Stored {
  const found = state.skills.find((item) => item.skill.id === skillId);
  if (!found) throw fail(404, "not_found", "That skill isn't there any more.");
  return found;
}

function placeOf(state: World, target: SkillTarget): { scope: SkillScope; team: Named | null; folder: string } {
  if (target.scope === "personal") return { scope: "personal", team: null, folder: "/Private/Skills" };
  if (target.scope === "workspace") return { scope: "workspace", team: null, folder: "/Skills" };
  const team = state.teams.find((item) => item.id === target.teamId) ?? null;
  return { scope: target.scope, team, folder: `/${team?.name ?? "Team folder"}/Skills` };
}

function bump(state: World, stored: Stored, reason: string | null) {
  const me = { userId: state.me.id, name: state.me.name, agent: null };
  const version = stored.skill.version + 1;
  stored.versions.push({ version, at: new Date().toISOString(), by: me, reason, description: stored.skill.description, instructions: stored.instructions, title: stored.skill.title });
  Object.assign(stored.skill, { version, updatedAt: new Date().toISOString(), updatedBy: me });
}

let client: SkillsClient | null = null;

/** The fake, one per tab, so changes stay while the page is open. */
export function fakeSkillsClient(): SkillsClient {
  client ??= createFakeSkillsClient(load);
  return client;
}

export function createFakeSkillsClient(loadWorld: (workspaceId: string) => Promise<World>): SkillsClient {
  return {
    async parts(w, filter = {}) {
      const state = await loadWorld(w);
      const q = filter.q?.toLowerCase().trim();
      const groups = new Map<string, { scope: SkillScope; team: Named | null; project: Named | null; skills: Skill[] }>();
      for (const stored of state.skills) {
        const skill = stored.skill;
        if (filter.scope && skill.scope !== filter.scope) continue;
        if (filter.teamId && skill.team?.id !== filter.teamId) continue;
        if (filter.state && skill.state !== filter.state) continue;
        if (q && !`${skill.title} ${skill.description ?? ""}`.toLowerCase().includes(q)) continue;
        const key = `${skill.scope}:${skill.team?.id ?? ""}:${skill.project?.id ?? ""}`;
        if (!groups.has(key)) groups.set(key, { scope: skill.scope, team: skill.team, project: skill.project, skills: [] });
        groups.get(key)!.skills.push(skill);
      }
      return wait({ parts: [...groups.values()] });
    },
    async get(w, skillId) {
      const state = await loadWorld(w);
      const stored = find(state, skillId);
      const detail: SkillDetail = { ...stored.skill, instructions: stored.instructions, frontMatter: stored.frontMatter, findings: stored.skill.scan.findings };
      return wait(detail);
    },
    async uses(w, skillId) {
      return wait({ uses: find(await loadWorld(w), skillId).uses });
    },
    async versions(w, skillId) {
      const stored = find(await loadWorld(w), skillId);
      return wait({ versions: stored.versions.map(({ version, at, by, reason }) => ({ version, at, by, reason })).reverse() });
    },
    async create(w, input) {
      const state = await loadWorld(w);
      const place = placeOf(state, input);
      const title = input.title.trim();
      if (state.skills.some((item) => item.skill.path === `${place.folder}/${title}`)) throw fail(409, "conflict", `There's already a skill called ${title} there.`);
      const me = { userId: state.me.id, name: state.me.name, agent: null };
      const at = new Date().toISOString();
      const stored: Stored = {
        skill: {
          id: uuid(),
          title,
          name: skillName(title),
          description: input.description.trim() || null,
          scope: place.scope,
          team: place.team,
          project: null,
          path: `${place.folder}/${title}`,
          state: "on",
          listed: Boolean(input.description.trim()),
          files: (input.files ?? []).map((item) => ({ path: item.path, size: item.content.length, nodeId: null })),
          droppedKeys: [],
          source: { kind: "person", by: me, importedFrom: null, at },
          scan: { status: "passed", findings: [], at },
          usedTimes: 0,
          lastUsedAt: null,
          version: 1,
          updatedAt: at,
          updatedBy: me,
          url: "#",
          canEdit: true,
          problem: null,
        },
        instructions: input.instructions,
        frontMatter: { name: skillName(title), description: input.description },
        versions: [{ version: 1, at, by: me, reason: null, description: input.description, instructions: input.instructions, title }],
        uses: [],
      };
      state.skills.push(stored);
      return wait(stored.skill);
    },
    async patch(w, skillId, patch) {
      const state = await loadWorld(w);
      const stored = find(state, skillId);
      if (patch.baseVersion !== stored.skill.version) throw fail(409, "conflict", "Someone changed this skill while you edited.");
      if (patch.title !== undefined) stored.skill.title = patch.title.trim();
      if (patch.description !== undefined) {
        stored.skill.description = patch.description.trim() || null;
        stored.skill.listed = Boolean(stored.skill.description);
      }
      if (patch.instructions !== undefined) stored.instructions = patch.instructions;
      bump(state, stored, null);
      // Edited: the workspace's own now, no longer Otterflo's verified copy.
      if (stored.skill.catalog) stored.skill.catalog = { ...stored.skill.catalog, verified: false };
      return wait(stored.skill);
    },
    async turnOff(w, skillId) {
      const stored = find(await loadWorld(w), skillId);
      stored.skill.state = "off";
      return wait(stored.skill);
    },
    async turnOn(w, skillId) {
      const stored = find(await loadWorld(w), skillId);
      stored.skill.state = "on";
      return wait(stored.skill);
    },
    async restore(w, skillId, version) {
      const state = await loadWorld(w);
      const stored = find(state, skillId);
      const old = stored.versions.find((item) => item.version === version);
      if (!old) throw fail(404, "not_found", "That version isn't there.");
      Object.assign(stored.skill, { title: old.title, description: old.description });
      stored.instructions = old.instructions;
      bump(state, stored, `Restored version ${version}`);
      for (const change of state.changes) if (change.skill.id === skillId) change.canUndo = false;
      for (const notes of state.notes.values()) for (const note of notes) if (note.skill.id === skillId && note.previousVersion === version) note.undone = true;
      return wait(stored.skill);
    },
    async remove(w, skillId) {
      const state = await loadWorld(w);
      state.skills = state.skills.filter((item) => item.skill.id !== skillId);
      for (const notes of state.notes.values()) for (const note of notes) if (note.skill.id === skillId) note.undone = true;
      return wait(undefined);
    },
    async recent(w) {
      const state = await loadWorld(w);
      return wait({ items: state.changes.filter((change) => Date.now() - Date.parse(change.at) < 7 * DAY) });
    },
    async importGithub(w, input) {
      const state = await loadWorld(w);
      const importId = uuid();
      const place = placeOf(state, input);
      const repo = input.repo.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, "");
      const titles = ["Press release", "Launch day checklist", "Social countdown"];
      const skills: Skill[] = [];
      for (const [index, title] of titles.entries()) {
        const created = await this.create(w, { scope: place.scope, teamId: input.teamId, title, description: ["Use this when announcing a launch to the press.", "Use this when planning the hours around a launch.", "Use this when posting a launch countdown."][index]!, instructions: `# ${title}\n` });
        const stored = find(state, created.id);
        stored.skill.source = { kind: "import", by: { userId: state.me.id, name: state.me.name, agent: null }, importedFrom: { kind: "github", repo, path: input.path ?? null, ref: input.ref ?? "main", sha: "a1b2c3d", url: `https://github.com/${repo}` }, at: new Date().toISOString() };
        if (index === 2) {
          stored.skill.state = "held";
          stored.skill.scan = { status: "held", findings: [{ check: "network", severity: "held", message: "Its script posts to a web address.", path: "scripts/post.sh", line: 3 }], at: new Date().toISOString() };
        }
        skills.push(stored.skill);
      }
      state.imports.set(importId, { status: "done", skills, held: 1, errors: [] });
      return wait({ importId });
    },
    async upload(w, input) {
      const state = await loadWorld(w);
      const importId = uuid();
      const name = input.zip?.name ?? input.files?.[0]?.path.split("/")[0] ?? "skill";
      const title = name.replace(/\.zip$/i, "").replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      const created = await this.create(w, { scope: input.scope, teamId: input.teamId, projectId: input.projectId, title, description: `Use this when … (from ${name})`, instructions: `# ${title}\n` });
      const stored = find(state, created.id);
      stored.skill.source = { kind: "import", by: { userId: state.me.id, name: state.me.name, agent: null }, importedFrom: { kind: "upload", fileName: input.zip?.name ?? name }, at: new Date().toISOString() };
      state.imports.set(importId, { status: "done", skills: [stored.skill], held: 0, errors: [] });
      return wait({ importId });
    },
    async importStatus(w, importId) {
      const state = await loadWorld(w);
      return wait(state.imports.get(importId) ?? { status: "failed", skills: [], held: 0, errors: ["That import isn't there."] });
    },
    async catalog(w) {
      const state = await loadWorld(w);
      const added = (id: string) => state.skills.find((item) => item.skill.catalog?.id === id)?.skill.id ?? null;
      return wait({ version: FAKE_CATALOG_VERSION, source: "bundled" as const, skills: FAKE_CATALOG.map((entry) => ({ ...entry, added: added(entry.id) })) });
    },
    async addFromCatalog(w, catalogId, target = { scope: "workspace" }) {
      const state = await loadWorld(w);
      const entry = FAKE_CATALOG.find((item) => item.id === catalogId);
      if (!entry) throw fail(404, "not_found", "That verified skill isn't in the list.");
      const created = await this.create(w, { ...target, title: entry.title, description: entry.summary, instructions: `# ${entry.title}\n` });
      const stored = find(state, created.id);
      stored.skill.source = { kind: "import", by: { userId: state.me.id, name: state.me.name, agent: null }, importedFrom: { kind: "catalog" }, at: new Date().toISOString() };
      stored.skill.catalog = { id: entry.id, title: entry.title, category: entry.category, version: FAKE_CATALOG_VERSION, verified: true };
      return wait(stored.skill);
    },
    async checkUpdate() {
      return wait({ upToDate: true as const });
    },
    async update(w, skillId) {
      return wait(find(await loadWorld(w), skillId).skill);
    },
    async settings(w) {
      return wait((await loadWorld(w)).settings);
    },
    async patchSettings(w, patch) {
      const state = await loadWorld(w);
      const settings = state.settings;
      if (patch.agentsSave !== undefined) settings.agentsSave = patch.agentsSave;
      if (patch.offerToSave !== undefined) settings.offerToSave = patch.offerToSave;
      if (patch.imports) settings.imports = { ...settings.imports, ...patch.imports };
      if (patch.workspaceMode) settings.workspaceMode = patch.workspaceMode;
      for (const change of patch.teams ?? []) {
        const row = settings.teams.find((team) => team.teamId === change.teamId);
        if (row) row.mode = change.mode;
      }
      return wait(settings);
    },
    async chatNotes(chatId) {
      const state = await loadWorld("");
      let notes = state.notes.get(chatId);
      if (!notes) {
        const launch = state.skills.find((item) => item.skill.title === "Launch email");
        notes = launch
          ? [
              { id: `sn-${chatId}-1`, at: ago(40_000), action: "improved", skill: launch.skill, reason: "added an alt-text check", runId: null, previousVersion: launch.skill.version - 1, undone: false, canUndo: true },
            ]
          : [];
        state.notes.set(chatId, notes);
      }
      return wait(notes);
    },
    async taskNotes(taskId, _workspaceId) {
      return this.chatNotes(`task-${taskId}`);
    },
  };
}

export type { World as FakeSkillsWorld };
