/**
 * The masking screen's logic (W38), as plain functions on immutable data: unsaved changes to
 * column rules, suggestions, audiences in order, who gets which audience, and masks as the
 * runner applies them. contracts/data-sources.md, "Audiences", "Column rules" and "Masking".
 */
import type { Audience, AudienceInput, Level, Mask, RulesColumn, RulesPatchColumn, RulesTable, SourceRules } from "./api";

// Masks -----------------------------------------------------------------------------------

const DOTS = "•••";

/** A value as a mask shows it; the same rules as apps/runner/src/sources/mask.rs. */
export function applyMask(mask: Mask, value: string): string {
  switch (mask) {
    case "email": {
      const at = value.indexOf("@");
      return at > 0 ? `${Array.from(value)[0]}${DOTS}${value.slice(at)}` : DOTS;
    }
    case "phone": {
      const digits = value.replace(/\D/g, "");
      return digits.length >= 2 ? `${DOTS}${digits.slice(-2)}` : DOTS;
    }
    case "card": {
      const digits = value.replace(/\D/g, "");
      return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : DOTS;
    }
    case "name": {
      const first = Array.from(value)[0];
      return first && first !== "•" ? `${first}${DOTS}` : DOTS;
    }
    case "full":
      return DOTS;
  }
}

/** The mask's name on the chip next to a column (W38). */
export const MASK_LABELS: Record<Mask, string> = {
  email: "Email",
  phone: "Phone",
  card: "Card",
  name: "Name",
  full: "Full",
};

/** What each mask leaves, for the mask menu. */
export const MASK_EXAMPLES: Record<Mask, { value: string; masked: string }> = {
  email: { value: "kendall.reed@acme.example", masked: applyMask("email", "kendall.reed@acme.example") },
  phone: { value: "+1 415 555 0142", masked: applyMask("phone", "+1 415 555 0142") },
  card: { value: "4242 4242 4242 4242", masked: applyMask("card", "4242 4242 4242 4242") },
  name: { value: "Kendall Reed", masked: applyMask("name", "Kendall Reed") },
  full: { value: "anything", masked: DOTS },
};

// Unsaved changes ---------------------------------------------------------------------------

/** One column's changes that aren't saved yet. Only what differs from the saved rules. */
export interface ColumnDraft {
  audiences?: Readonly<Record<string, Level>>;
  default?: "visible" | "hidden";
  mask?: Mask;
}

/** Unsaved changes by column key (`schema.table.column`). */
export type RulesDraft = Readonly<Record<string, ColumnDraft>>;

export const emptyDraft: RulesDraft = Object.freeze({});

export interface ColumnRef {
  schema: string;
  table: string;
  column: string;
}

export const columnKey = ({ schema, table, column }: ColumnRef) => JSON.stringify([schema, table, column]);

function parseKey(key: string): ColumnRef {
  const [schema, table, column] = JSON.parse(key) as [string, string, string];
  return { schema, table, column };
}

export function findColumn(rules: SourceRules, ref: ColumnRef): RulesColumn | undefined {
  return rules.tables.find((t) => t.schema === ref.schema && t.name === ref.table)?.columns.find((c) => c.name === ref.column);
}

/** A column with its unsaved changes applied. */
export function withDraft(column: RulesColumn, draft: ColumnDraft | undefined): RulesColumn {
  if (!draft) return column;
  return {
    ...column,
    audiences: { ...column.audiences, ...draft.audiences },
    default: draft.default ?? column.default,
    mask: draft.mask ?? column.mask,
  };
}

/** Puts one column's draft back, dropping what matches the saved column. */
function settle(draft: RulesDraft, key: string, saved: RulesColumn, next: ColumnDraft): RulesDraft {
  const audiences = Object.fromEntries(Object.entries(next.audiences ?? {}).filter(([id, level]) => saved.audiences[id] !== level));
  const clean: ColumnDraft = {
    ...(Object.keys(audiences).length ? { audiences } : {}),
    ...(next.default !== undefined && next.default !== saved.default ? { default: next.default } : {}),
    ...(next.mask !== undefined && next.mask !== saved.mask ? { mask: next.mask } : {}),
  };
  const { [key]: _, ...rest } = draft;
  return Object.keys(clean).length ? { ...rest, [key]: clean } : rest;
}

/**
 * Sets one audience's level for a column; `null` is the default audience, which sees visible
 * columns only (a masked level becomes hidden for it).
 */
export function setLevel(draft: RulesDraft, rules: SourceRules, ref: ColumnRef, audienceId: string | null, level: Level): RulesDraft {
  const saved = findColumn(rules, ref);
  if (!saved) return draft;
  const key = columnKey(ref);
  const current = draft[key] ?? {};
  if (audienceId === null) return settle(draft, key, saved, { ...current, default: level === "visible" ? "visible" : "hidden" });
  if (!(audienceId in saved.audiences)) return draft;
  return settle(draft, key, saved, { ...current, audiences: { ...current.audiences, [audienceId]: level } });
}

export function setMask(draft: RulesDraft, rules: SourceRules, ref: ColumnRef, mask: Mask): RulesDraft {
  const saved = findColumn(rules, ref);
  if (!saved) return draft;
  const key = columnKey(ref);
  return settle(draft, key, saved, { ...(draft[key] ?? {}), mask });
}

/** Sets every column of a table to one level for one audience (or the default audience). */
export function setTableLevel(draft: RulesDraft, rules: SourceRules, table: RulesTable, audienceId: string | null, level: Level): RulesDraft {
  let next = draft;
  for (const column of table.columns) {
    next = setLevel(next, rules, { schema: table.schema, table: table.name, column: column.name }, audienceId, level);
  }
  return next;
}

/** How many choices are unsaved: each audience's level, the default's and the mask count one each. */
export function changeCount(draft: RulesDraft): number {
  let count = 0;
  for (const column of Object.values(draft)) {
    count += Object.keys(column.audiences ?? {}).length + (column.default !== undefined ? 1 : 0) + (column.mask !== undefined ? 1 : 0);
  }
  return count;
}

/** The draft as `PATCH /rules` takes it. */
export function toPatch(draft: RulesDraft): RulesPatchColumn[] {
  return Object.entries(draft).map(([key, column]) => ({
    ...parseKey(key),
    ...(column.audiences ? { audiences: { ...column.audiences } } : {}),
    ...(column.default !== undefined ? { default: column.default } : {}),
    ...(column.mask !== undefined ? { mask: column.mask } : {}),
  }));
}

/** Drops changes the saved rules have caught up with, or that name an audience that is gone. */
export function rebase(draft: RulesDraft, rules: SourceRules): RulesDraft {
  let next: RulesDraft = emptyDraft;
  for (const [key, column] of Object.entries(draft)) {
    const saved = findColumn(rules, parseKey(key));
    if (!saved) continue;
    const audiences = Object.fromEntries(Object.entries(column.audiences ?? {}).filter(([id]) => id in saved.audiences));
    next = settle(next, key, saved, { ...column, audiences });
  }
  return next;
}

// Suggestions ------------------------------------------------------------------------------------

/** Card numbers and bank accounts start hidden, even where other personal columns are masked. */
export function isPayment(column: RulesColumn): boolean {
  if (column.suggestion?.mask === "card") return true;
  const words = column.name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  return words.some((word) => word === "iban" || word === "cvv" || word === "cvc");
}

/** The audiences that hold the source's own team: they keep personal columns visible. */
export function owningAudienceIds(audiences: readonly Audience[], folderTeamId: string): Set<string> {
  return new Set(audiences.filter((audience) => audience.teamIds.includes(folderTeamId)).map((audience) => audience.id));
}

/**
 * What a suggestion asks of a column: visible for the audiences of the source's own team, masked
 * (hidden for payment columns) for the others, hidden for everyone else, with the suggested mask.
 */
export function suggestedColumn(column: RulesColumn, audiences: readonly Audience[], folderTeamId: string): ColumnDraft | null {
  if (!column.suggestion) return null;
  const owners = owningAudienceIds(audiences, folderTeamId);
  const outside: Level = isPayment(column) ? "hidden" : "masked";
  return {
    audiences: Object.fromEntries(audiences.map((audience) => [audience.id, owners.has(audience.id) ? "visible" : outside])),
    default: "hidden",
    mask: column.suggestion.mask,
  };
}

/** The columns of a table whose names look personal. */
export const suggestedColumns = (table: RulesTable) => table.columns.filter((column) => column.suggestion !== null);

/** Whether a table's personal columns are already as suggested (with unsaved changes). */
export function followsSuggestions(table: RulesTable, draft: RulesDraft, audiences: readonly Audience[], folderTeamId: string): boolean {
  return suggestedColumns(table).every((column) => {
    const wanted = suggestedColumn(column, audiences, folderTeamId)!;
    const now = withDraft(column, draft[columnKey({ schema: table.schema, table: table.name, column: column.name })]);
    return (
      now.default === wanted.default &&
      now.mask === wanted.mask &&
      Object.entries(wanted.audiences ?? {}).every(([id, level]) => now.audiences[id] === level)
    );
  });
}

/** Applies the suggestions of the given tables as unsaved changes. Nothing is saved on its own. */
export function applySuggestions(
  draft: RulesDraft,
  rules: SourceRules,
  tables: readonly RulesTable[],
  folderTeamId: string,
): RulesDraft {
  let next = draft;
  for (const table of tables) {
    for (const column of suggestedColumns(table)) {
      const wanted = suggestedColumn(column, rules.audiences, folderTeamId)!;
      const key = columnKey({ schema: table.schema, table: table.name, column: column.name });
      next = settle(next, key, column, { ...next[key], ...wanted, audiences: { ...next[key]?.audiences, ...wanted.audiences } });
    }
  }
  return next;
}

// Audiences ------------------------------------------------------------------------------------

/** Moves an audience up (-1) or down (+1). The list stays most permissive first. */
export function moveAudience(audiences: readonly Audience[], id: string, by: -1 | 1): Audience[] {
  const from = audiences.findIndex((audience) => audience.id === id);
  const to = from + by;
  if (from === -1 || to < 0 || to >= audiences.length) return [...audiences];
  const next = [...audiences];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

/** The list as `PUT /audiences` takes it. A new audience has no id. */
export function audiencesInput(audiences: ReadonlyArray<Omit<Audience, "id"> & { id?: string }>): AudienceInput[] {
  return audiences.map((audience) => ({
    ...(audience.id ? { id: audience.id } : {}),
    name: audience.name,
    teamIds: [...audience.teamIds],
    ...(audience.dbRole ? { dbRole: audience.dbRole } : {}),
  }));
}

/** A problem with an audience's name and teams, or null. */
export function audienceProblem(name: string, teamIds: readonly string[], others: readonly Audience[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name the audience.";
  if (trimmed.length > 60) return "Use at most 60 characters.";
  if (others.some((other) => other.name.toLowerCase() === trimmed.toLowerCase())) return `An audience is named ${trimmed} already.`;
  if (teamIds.length === 0) return "Pick at least one team.";
  if (others.length >= 20) return "A source has at most 20 audiences.";
  return null;
}

/**
 * A person's audience: the first in the list that has one of their teams. Everyone is in
 * General. Null is the default audience, which sees visible columns only.
 */
export function audienceForPerson(audiences: readonly Audience[], teamIds: readonly string[], generalTeamId: string | null): Audience | null {
  const theirs = new Set(teamIds);
  if (generalTeamId) theirs.add(generalTeamId);
  return audiences.find((audience) => audience.teamIds.some((teamId) => theirs.has(teamId))) ?? null;
}

export interface PersonLike {
  userId: string;
  name: string;
  role: "owner" | "admin" | "member";
  /** Their teams besides General. */
  teamIds?: readonly string[];
}

/** Who can query a source in a team folder: its team's members, owners and admins. */
export function canQuery(person: PersonLike, folderTeamId: string, generalTeamId: string | null): boolean {
  return person.role !== "member" || folderTeamId === generalTeamId || (person.teamIds ?? []).includes(folderTeamId);
}

/** Everyone who can query the source, with the audience they get, in the list's order. */
export function whoGetsWhich<P extends PersonLike>(
  people: readonly P[],
  audiences: readonly Audience[],
  folderTeamId: string,
  generalTeamId: string | null,
): Array<{ person: P; audience: Audience | null }> {
  const rank = (audience: Audience | null) => (audience ? audiences.indexOf(audience) : audiences.length);
  return people
    .filter((person) => canQuery(person, folderTeamId, generalTeamId))
    .map((person) => ({ person, audience: audienceForPerson(audiences, person.teamIds ?? [], generalTeamId) }))
    .sort((a, b) => rank(a.audience) - rank(b.audience) || a.person.name.localeCompare(b.person.name));
}

/** What each audience sees of a table, column by column, for the side matrix (W38). */
export function seenByAudience(table: RulesTable, draft: RulesDraft, audiences: readonly Audience[]): Array<{ audienceId: string | null; levels: Level[] }> {
  const columns = table.columns.map((column) => withDraft(column, draft[columnKey({ schema: table.schema, table: table.name, column: column.name })]));
  return [
    ...audiences.map((audience) => ({ audienceId: audience.id, levels: columns.map((column) => column.audiences[audience.id] ?? "hidden") })),
    { audienceId: null, levels: columns.map((column) => column.default) },
  ];
}

/** Masked columns per table, for the badges in the tree: masked for at least one audience. */
export function maskedCount(table: RulesTable): number {
  return table.columns.filter((column) => Object.values(column.audiences).includes("masked")).length;
}

// A sample row (W38, side) ------------------------------------------------------------------

/** An invented value for a column, by its mask, then its name and type: what the sample row starts from. */
export function sampleValue(column: Pick<RulesColumn, "name" | "type" | "mask">): string {
  const name = column.name.toLowerCase();
  const type = column.type.toLowerCase();
  if (column.mask === "email" || /e-?mail/.test(name)) return "reese@morrowco.example";
  if (column.mask === "phone" || /phone|mobile|fax/.test(name)) return "+1 415 555 0142";
  if (column.mask === "card" || /card|(^|_)pan($|_)/.test(name)) return "4242 4242 4242 4242";
  if (/company|account|org|customer/.test(name)) return "Morrow & Co";
  if (/first.?name|given/.test(name)) return "Reese";
  if (/last.?name|surname|family/.test(name)) return "Morrow";
  if (column.mask === "name" || /name|contact/.test(name)) return "Reese Morrow";
  if (/iban/.test(name)) return "GB82 WEST 1234 5698 7654 32";
  if (/ssn|tax|national|passport/.test(name)) return "123-45-6789";
  if (/address|street/.test(name)) return "18 Harbor Way";
  if (/city/.test(name)) return "Portland";
  if (/zip|postal/.test(name)) return "97205";
  if (/birth|dob/.test(name)) return "1988-04-12";
  if (/(^|_)ip($|_)|ip_?address/.test(name)) return "203.0.113.24";
  if (/token|secret|password|hash|salt|api.?key/.test(name)) return "sk_4f9a2c71e0";
  if (/title|role|job/.test(name)) return "Founder";
  if (/timestamp|time/.test(type)) return "2026-11-20 17:56";
  if (type === "date") return "2026-11-20";
  if (/bool/.test(type)) return "true";
  if (/int|serial/.test(type) || name === "id" || name.endsWith("_id")) return "3104";
  if (/numeric|decimal|float|double|real|money/.test(type)) return "27.50";
  return "Sample";
}

/** One value of the sample row as an audience gets it: as it is, or masked. */
export interface SamplePart {
  column: string;
  text: string;
  masked: boolean;
}

/** The most columns the sample row shows. */
const SAMPLE_COLUMNS = 3;

/**
 * One invented row as each audience gets it, from the masks and the levels as they stand with
 * unsaved changes (W38): the columns the named audiences see differently (else the first ones
 * anyone sees), each visible, masked with its mask, or left out. No query: the values are made up.
 */
export function sampleRows(
  table: RulesTable,
  draft: RulesDraft,
  audiences: readonly Audience[],
): Array<{ audienceId: string | null; parts: SamplePart[] }> {
  const rows = seenByAudience(table, draft, audiences);
  const columns = table.columns.map((column) => withDraft(column, draft[columnKey({ schema: table.schema, table: table.name, column: column.name })]));
  const indexes = columns.map((_, index) => index);
  const seen = indexes.filter((index) => rows.some((row) => row.levels[index] !== "hidden"));
  // Picked by how the named audiences differ, when there are two or more; Everyone else sees least anyway.
  const named = rows.filter((row) => row.audienceId !== null);
  const compared = named.length >= 2 ? named : rows;
  const differ = seen.filter((index) => compared.some((row) => row.levels[index] !== compared[0]!.levels[index]));
  const shown = (differ.length ? differ : seen).slice(0, SAMPLE_COLUMNS);
  return rows.map((row) => ({
    audienceId: row.audienceId,
    parts: shown.flatMap((index) => {
      const column = columns[index]!;
      const level = row.levels[index];
      if (level === "hidden") return [];
      const value = sampleValue(column);
      return [{ column: column.name, text: level === "masked" ? applyMask(column.mask, value) : value, masked: level === "masked" }];
    }),
  }));
}
