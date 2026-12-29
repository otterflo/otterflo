import type { MessageAboutRead } from "@/lib/api/types";
import {
  HELPER_STATES,
  HELPERS_DEFAULTS,
  HELPERS_MOST,
  type ApprovalLead,
  type AskPerson,
  type AskToMerge,
  type ChecksState,
  type Helper,
  type HelperRow,
  type HelpersSettings,
  type HelperState,
  type HelperWaitingFor,
  type HelperWhere,
  type HelpersWait,
  type InFlightLead,
  type InFlightPullRequest,
  type LeadHelpers,
  type MoneyAndMinutes,
  type PlaceBillingRef,
  type RunSwarm,
  type RunSwarmFields,
  type StartCard,
  type StartRow,
  type SwarmEstimate,
  type SwarmSummary,
} from "./types";

/*
 * What the API sends about leads and their agents, read defensively: a field the client doesn't
 * know, or one that isn't what contracts/agent-swarms.md says, is left out rather than trusted.
 */

type Data = Record<string, unknown>;

const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const count = (value: unknown): number => {
  const n = num(value);
  return n !== null && n > 0 ? Math.floor(n) : 0;
};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : []);

export function isHelperState(value: unknown): value is HelperState {
  return typeof value === "string" && (HELPER_STATES as readonly string[]).includes(value);
}

function agentRef(value: unknown): { id: string; name: string } | null {
  const data = obj(value);
  if (!data) return typeof value === "string" && value ? { id: value, name: "" } : null;
  const id = str(data.id);
  return id ? { id, name: str(data.name) ?? "" } : null;
}

function modelRef(value: unknown): { provider: string; id: string } | null {
  const data = obj(value);
  const provider = str(data?.provider);
  const id = str(data?.id);
  return provider && id ? { provider, id } : null;
}

function billing(value: unknown): PlaceBillingRef | null {
  const data = obj(value);
  const model = str(data?.model);
  return model ? { model, compute: str(data?.compute) ?? "" } : null;
}

function where(value: unknown): HelperWhere | null {
  const data = obj(value);
  if (!data) return null;
  const at = str(data.where);
  const name = str(data.name);
  return at || name ? { where: at ?? "", name: name ?? at ?? "", billing: billing(data.billing) } : null;
}

function scope(value: unknown): { write: string[]; shared: string[] } {
  const data = obj(value);
  return { write: strings(data?.write), shared: strings(data?.shared) };
}

function moneyAndMinutes(value: unknown): MoneyAndMinutes | null {
  const data = obj(value);
  const cents = num(data?.maxCostCents);
  const minutes = num(data?.maxMinutes);
  return cents !== null || minutes !== null ? { maxCostCents: cents ?? 0, maxMinutes: minutes ?? 0 } : null;
}

function checks(value: unknown): ChecksState | null {
  return value === "passing" || value === "failing" || value === "pending" ? value : null;
}

function lines(value: unknown): { added: number; removed: number } | null {
  const data = obj(value);
  const added = num(data?.added);
  const removed = num(data?.removed);
  return added !== null && removed !== null ? { added: Math.max(0, added), removed: Math.max(0, removed) } : null;
}

function waitingFor(value: unknown): HelperWaitingFor | null {
  const data = obj(value);
  switch (data?.kind) {
    case "approval":
      return { kind: "approval", tool: str(data.tool) ?? "" };
    case "place":
      return { kind: "place", name: str(data.name) ?? "" };
    case "sign_in":
      return { kind: "sign_in", agent: str(data.agent) ?? "" };
    case "slot":
      return { kind: "slot" };
    default:
      return null;
  }
}

/** One helper as the API sends it ("The MCP tools", Helper), or null without a handle and a state. */
export function parseHelper(value: unknown): Helper | null {
  const data = obj(value);
  if (!data) return null;
  const task = obj(data.task);
  const handle = str(data.helper) ?? str(task?.id);
  if (!handle || !isHelperState(data.state)) return null;
  const run = obj(data.run);
  const spent = obj(data.spent);
  const progress = obj(data.progress);
  const review = obj(data.review);
  const pullRequest = obj(review?.pullRequest);
  const prNumber = num(pullRequest?.number);
  return {
    helper: handle,
    task: { id: str(task?.id) ?? handle, title: str(task?.title) ?? handle, path: str(task?.path) ?? "", team: str(task?.team) ?? "" },
    state: data.state,
    run: run && str(run.id)
      ? { id: str(run.id)!, status: str(run.status) ?? "", attempt: count(run.attempt) || 1, startedAt: str(run.startedAt), finishedAt: str(run.finishedAt) }
      : null,
    agent: agentRef(data.agent) ?? { id: "", name: "" },
    model: modelRef(data.model),
    mode: str(data.mode),
    where: where(data.where),
    scope: scope(data.scope),
    combine: data.combine === "lead_branch" || data.combine === "pull_requests" ? data.combine : null,
    slice: moneyAndMinutes(data.slice),
    spent: spent ? { costCents: Math.max(0, num(spent.costCents) ?? 0), minutes: Math.max(0, num(spent.minutes) ?? 0) } : null,
    progress: progress ? { steps: count(progress.steps), lastStep: str(progress.lastStep), lastEventAt: str(progress.lastEventAt) } : null,
    waitingFor: waitingFor(data.waitingFor),
    review: review
      ? {
          files: count(review.files),
          kept: count(review.kept),
          rewound: count(review.rewound),
          lines: lines(review.lines),
          pullRequest:
            pullRequest && prNumber !== null
              ? { number: prNumber, state: str(pullRequest.state) ?? "open", checks: checks(pullRequest.checks), url: str(pullRequest.url) }
              : null,
        }
      : null,
  };
}

/** A row of a lead's list: a helper, or one hidden from the reader (`{ hidden: true, team }`). */
export function parseHelperRow(value: unknown, index: number): HelperRow | null {
  const data = obj(value);
  if (!data) return null;
  if (data.hidden === true) {
    return { hidden: true, team: str(data.team) ?? "", key: str(data.helper) ?? `hidden-${index}`, state: isHelperState(data.state) ? data.state : null };
  }
  return parseHelper(data);
}

export function parseHelperRows(value: unknown): HelperRow[] {
  if (!Array.isArray(value)) return [];
  const rows: HelperRow[] = [];
  const seen = new Set<string>();
  value.forEach((item, index) => {
    const row = parseHelperRow(item, index);
    if (!row) return;
    const key = "hidden" in row ? row.key : row.helper;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  });
  return rows;
}

export function parseSwarmSummary(value: unknown): SwarmSummary | null {
  const data = obj(value);
  const id = str(data?.id);
  if (!data || !id) return null;
  const left = obj(data.left);
  const limits = obj(data.limits);
  return {
    id,
    left: left ? { costCents: Math.max(0, num(left.costCents) ?? 0), minutes: Math.max(0, num(left.minutes) ?? 0) } : null,
    going: count(data.going),
    pending: count(data.pending),
    total: count(data.total),
    limits: limits
      ? { maxPerLead: count(limits.maxPerLead), maxAtOnce: count(limits.maxAtOnce), maxDepth: count(limits.maxDepth) }
      : null,
  };
}

/** `{ swarm, helpers }`; anything else reads as a lead with no agents. */
export function parseLeadHelpers(value: unknown): LeadHelpers {
  const data = obj(value);
  return { swarm: parseSwarmSummary(data?.swarm), helpers: parseHelperRows(data?.helpers) };
}

const COUNT_KEYS = ["pending", "queued", "working", "needsPerson", "finished", "failed", "stopped"] as const;

export function parseRunSwarm(value: unknown): RunSwarm | null {
  const data = obj(value);
  const id = str(data?.id);
  if (!data || !id) return null;
  const counts = obj(data.counts);
  return {
    id,
    counts: Object.fromEntries(COUNT_KEYS.map((key) => [key, count(counts?.[key])])) as RunSwarm["counts"],
    reservedCents: Math.max(0, num(data.reservedCents) ?? 0),
    reservedMinutes: Math.max(0, num(data.reservedMinutes) ?? 0),
    spentCents: Math.max(0, num(data.spentCents) ?? 0),
    spentMinutes: Math.max(0, num(data.spentMinutes) ?? 0),
  };
}

function helpersWait(value: unknown): HelpersWait | null {
  const data = obj(value);
  return data ? { since: str(data.since), until: str(data.until), helpers: strings(data.helpers) } : null;
}

/** A run's fields as a lead or a helper ("REST", Run). Older servers send none: a plain run. */
export function runSwarmFields(run: unknown): RunSwarmFields {
  const data = obj(run) ?? {};
  const helper = obj(data.helper);
  const lead = obj(helper?.lead);
  const swarmId = str(helper?.swarmId) ?? str(data.swarmId);
  return {
    parentRunId: str(data.parentRunId),
    rootRunId: str(data.rootRunId),
    depth: count(data.depth),
    swarmId: str(data.swarmId),
    helper:
      helper && swarmId
        ? {
            swarmId,
            lead: {
              runId: str(lead?.runId),
              connectionId: str(lead?.connectionId),
              agent: agentRef(lead?.agent) ?? { id: "", name: "" },
              kind: str(lead?.kind),
              taskId: str(lead?.taskId),
            },
            attempt: count(helper.attempt) || 1,
          }
        : null,
    swarm: parseRunSwarm(data.swarm),
    helpersWait: helpersWait(data.helpersWait),
  };
}

export function parseEstimate(value: unknown): SwarmEstimate | null {
  const data = obj(value);
  if (!data) return null;
  const places = Array.isArray(data.places)
    ? data.places.flatMap((item) => {
        const place = obj(item);
        const name = str(place?.name) ?? str(place?.where);
        return place && name ? [{ where: str(place.where) ?? "", name, billing: billing(place.billing), helpers: count(place.helpers) }] : [];
      })
    : [];
  const plan = obj(data.plan);
  const planName = str(plan?.name);
  return {
    helpers: count(data.helpers),
    maxCostCents: Math.max(0, num(data.maxCostCents) ?? 0),
    maxMinutes: Math.max(0, num(data.maxMinutes) ?? 0),
    sandboxMinutes: Math.max(0, num(data.sandboxMinutes) ?? 0),
    places,
    plan: planName ? { name: planName, sessionsAtOnce: count(plan?.sessionsAtOnce) } : null,
    includedMinutesLeft: num(data.includedMinutesLeft),
  };
}

const clamp = (value: unknown, fallback: number, most: number, least = 0) => {
  const n = num(value);
  return n === null ? fallback : Math.min(most, Math.max(least, Math.floor(n)));
};

/** The agent settings' `helpers`, with the contract's defaults for what isn't there. */
export function parseHelpersSettings(value: unknown): HelpersSettings {
  const data = obj(value);
  if (!data) return HELPERS_DEFAULTS;
  const routines = obj(data.routines);
  const maxPerLead = clamp(data.maxPerLead, HELPERS_DEFAULTS.maxPerLead, HELPERS_MOST.maxPerLead, 1);
  const maxAtOnce = clamp(data.maxAtOnce, HELPERS_DEFAULTS.maxAtOnce, HELPERS_MOST.maxAtOnce, 1);
  return {
    enabled: data.enabled !== false,
    maxPerLead,
    maxAtOnce,
    maxDepth: clamp(data.maxDepth, HELPERS_DEFAULTS.maxDepth, HELPERS_MOST.maxDepth, 1),
    retries: clamp(data.retries, HELPERS_DEFAULTS.retries, HELPERS_MOST.retries),
    routines: {
      maxPerLead: clamp(routines?.maxPerLead, HELPERS_DEFAULTS.routines.maxPerLead, maxPerLead, 0),
      maxAtOnce: clamp(routines?.maxAtOnce, HELPERS_DEFAULTS.routines.maxAtOnce, maxAtOnce, 1),
    },
    plans: data.plans === "off" ? "off" : "allowed",
  };
}

/** Whether the agent settings carry `helpers` at all: an API from before agents started agents doesn't. */
export function hasHelpersSettings(settings: unknown): boolean {
  return Boolean(obj(obj(settings)?.helpers));
}

/** An approval's `lead` ("Approvals"), or null for a card no lead's agent asked. */
export function parseApprovalLead(value: unknown): ApprovalLead | null {
  const data = obj(value);
  if (!data) return null;
  const runId = str(data.runId);
  const connectionId = str(data.connectionId);
  if (!runId && !connectionId) return null;
  return {
    runId,
    connectionId,
    agent: agentRef(data.agent) ?? { id: "", name: "" },
    kind: str(data.kind),
    chatId: str(data.chatId),
    taskId: str(data.taskId),
    title: str(data.title),
  };
}

// The start card -------------------------------------------------------------------------------------

function startRow(value: unknown): StartRow | null {
  const data = obj(value);
  if (!data) return null;
  const retry = str(data.retry) ?? str(data.helper);
  const title = str(data.title) ?? str(obj(data.task)?.title) ?? retry;
  if (!title) return null;
  const budget = obj(data.slice) ?? obj(data.budget);
  const cents = num(budget?.maxCostCents);
  const minutes = num(budget?.maxMinutes);
  return {
    title,
    agent: agentRef(data.agent),
    model: modelRef(data.model),
    team: str(data.team) ?? str(obj(data.task)?.team),
    scope: data.scope ? scope(data.scope) : null,
    slice: cents !== null || minutes !== null ? { ...(cents !== null ? { maxCostCents: cents } : {}), ...(minutes !== null ? { maxMinutes: minutes } : {}) } : null,
    where: where(data.where) ?? (str(data.where) ? { where: str(data.where)!, name: placeWord(str(data.where)!), billing: null } : null),
    retry: str(data.retry),
  };
}

/** A `where` the call named, before the API placed it: `cloud` is Otterflo cloud; `lead` and `auto` aren't places yet. */
function placeWord(value: string): string {
  if (value === "cloud") return "Otterflo cloud";
  if (value === "lead") return "Where this run is";
  if (value === "auto") return "Automatic";
  return value;
}

/** The API's words for a start, without the question the card's title already asks. */
function startWords(value: unknown): string | null {
  const words = str(value);
  return words ? words.replace(/^Start \d+ agents?\?\s*/, "").trim() || null : null;
}

/**
 * The `start_helpers` card's picture of what it would start. The API sends its own reading of
 * the call beside the card (`start`, the plan the API checked without saving anything: each run
 * as it would start with its estimate and words, and the pool, plan and private-context lines);
 * without it the card reads the call's own input (`input.helpers`), which says less. Null when
 * neither lists a run.
 */
export function readStartCard(approval: { input?: unknown; start?: unknown; estimate?: unknown }): StartCard | null {
  const input = obj(approval.input);
  const start = obj(approval.start) ?? obj(input?.plan);
  const items = Array.isArray(start?.helpers) ? start!.helpers : Array.isArray(input?.helpers) ? input!.helpers : null;
  if (!items) return null;
  const rows = items.map(startRow).filter((row): row is StartRow => row !== null);
  if (rows.length === 0) return null;
  const privateContext = obj(start?.privateContext);
  const plan = obj(start?.plan);
  const estimate = parseEstimate(approval.estimate ?? start?.estimate);
  return {
    rows,
    estimate,
    pool: moneyAndMinutes(start?.pool),
    privateContext: privateContext
      ? { used: strings(privateContext.used), team: str(privateContext.team), text: str(privateContext.text) }
      : null,
    plan: str(plan?.name) ? { name: str(plan?.name)!, sessionsAtOnce: count(plan?.sessionsAtOnce) } : (estimate?.plan ?? null),
    notes: strings(start?.notes),
    words: startWords(start?.words),
  };
}

// Decision cards ---------------------------------------------------------------------------------------

/** `ask_person`'s input: a title and one to five options; null when it isn't one. */
export function readAskPerson(input: unknown): AskPerson | null {
  const data = obj(input);
  const title = str(data?.title);
  if (!data || !title) return null;
  const options = Array.isArray(data.options)
    ? data.options.flatMap((item) => {
        const option = obj(item);
        const label = str(option?.label) ?? (typeof item === "string" && item.trim() ? item : null);
        return label ? [{ label: label.trim(), primary: option?.primary === true }] : [];
      })
    : [];
  if (options.length === 0 && data.other !== true) return null;
  const images = Array.isArray(data.images)
    ? data.images.flatMap((item) => {
        const image = obj(item);
        const path = str(image?.path);
        return path && path.startsWith("/") ? [{ path, alt: str(image?.alt) }] : [];
      })
    : [];
  return {
    id: str(data.id) ?? title,
    title: title.trim(),
    summary: str(data.summary),
    options: options.slice(0, 5),
    other: data.other === true,
    images,
    about: readPlace(data.about),
  };
}

/** The file a question is about and the words quoted from it, as the API keeps them; null for a question about no place. */
function readPlace(value: unknown): MessageAboutRead | null {
  const data = obj(value);
  const id = str(data?.id);
  const name = str(data?.name);
  if (data?.kind !== "node" || !id || !name) return null;
  const parts = Array.isArray(data.parts)
    ? data.parts.flatMap((item) => {
        const part = obj(item);
        const label = str(part?.label);
        return label ? [{ kind: str(part?.kind) ?? "passage", label, ...(str(part?.text) ? { text: str(part?.text)! } : {}) }] : [];
      })
    : [];
  return { kind: "node", id, name, nodeId: str(data.nodeId) ?? id, parts };
}

/**
 * `ask_to_merge`: the pull request it asks to merge. The call names it (`repo` or `path`, and
 * `number`); what the API read of it (title, checks, files, lines, state) comes beside the card
 * as `pullRequest`.
 */
export function readAskToMerge(approval: { input?: unknown; pullRequest?: unknown }): AskToMerge | null {
  const input = obj(approval.input);
  const pr = obj(approval.pullRequest);
  const number = num(input?.number) ?? num(pr?.number);
  if (number === null) return null;
  return {
    repo: str(input?.repo) ?? str(pr?.repo),
    path: str(input?.path),
    number,
    headSha: str(input?.headSha),
    summary: str(input?.summary),
    pullRequest: pr
      ? {
          title: str(pr.title) ?? `Pull request #${number}`,
          url: str(pr.url),
          state: str(pr.state) ?? "open",
          checks: checks(pr.checks),
          files: num(pr.files),
          lines: lines(pr.lines),
          blocked: str(pr.blocked),
          headBranch: str(pr.headBranch),
          baseBranch: str(pr.baseBranch),
          author: str(pr.author),
          fromFork: pr.fromFork === true,
        }
      : null,
  };
}

// In flight ----------------------------------------------------------------------------------------------

function inFlightLead(value: unknown): InFlightLead | null {
  const data = obj(value);
  if (!data) return null;
  const swarm = obj(data.swarm);
  const lead = obj(data.lead) ?? obj(data.run);
  const swarmId = str(swarm?.id) ?? str(data.swarmId);
  if (!swarmId) return null;
  const spent = obj(data.spent);
  const runSwarm = parseRunSwarm(lead?.swarm);
  const usage = obj(lead?.usage);
  const leadCents = num(usage?.costCents) ?? 0;
  return {
    swarmId,
    run: {
      id: str(lead?.id),
      agent: agentRef(lead?.agent) ?? agentRef(data.agent) ?? { id: "", name: "" },
      title: str(lead?.title) ?? str(data.title) ?? "",
      chatId: str(lead?.chatId),
      taskId: str(lead?.taskId),
      status: str(lead?.status) ?? "",
      budget: moneyAndMinutes(lead?.budget),
    },
    device: str(data.device) ?? str(obj(lead?.agent)?.device),
    spent: spent
      ? { costCents: Math.max(0, num(spent.costCents) ?? 0), minutes: Math.max(0, num(spent.minutes) ?? 0) }
      : runSwarm
        ? { costCents: runSwarm.spentCents + leadCents, minutes: runSwarm.spentMinutes }
        : null,
    helpers: parseHelperRows(data.helpers),
  };
}

function inFlightPullRequest(value: unknown): InFlightPullRequest | null {
  const data = obj(value);
  const number = num(data?.number);
  const repo = str(data?.repo);
  if (!data || number === null || !repo) return null;
  const from = obj(data.from);
  const fromKind = from?.kind === "chat" || from?.kind === "task" ? from.kind : null;
  const fromId = str(from?.id) ?? str(from?.chatId) ?? str(from?.taskId);
  const watch = data.watch;
  return {
    repo,
    mountId: str(data.mountId),
    number,
    title: str(data.title) ?? `#${number}`,
    url: str(data.url),
    checks: checks(data.checks) ?? checks(obj(data.checks)?.state),
    watching: watch === true || obj(watch)?.on === true,
    from: fromKind && fromId ? { kind: fromKind, id: fromId, title: str(from?.title) ?? "" } : null,
  };
}

export interface InFlightRaw {
  cards: unknown[];
  leads: InFlightLead[];
  pullRequests: InFlightPullRequest[];
  runs: unknown[];
}

/** `GET /v1/workspaces/:id/in-flight`: the four lists, each read on its own; the cards and runs as their own features read them. */
export function parseInFlightRaw(value: unknown): InFlightRaw {
  const data = obj(value);
  const list = (key: string) => (Array.isArray(data?.[key]) ? (data![key] as unknown[]) : []);
  return {
    cards: list("cards"),
    leads: list("leads").map(inFlightLead).filter((lead): lead is InFlightLead => lead !== null),
    pullRequests: list("pullRequests").map(inFlightPullRequest).filter((pr): pr is InFlightPullRequest => pr !== null),
    runs: list("runs"),
  };
}
