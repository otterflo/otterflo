/**
 * W59's database card: the columns the name rules don't show as they are, on the recommended rules
 * (personal ones masked, secrets hidden) unless the person changes one, and what
 * `POST …/onboarding/database/:sourceId/rules` gets (contracts/onboarding.md, "A database"). Only
 * the person's changes are sent: the API applies the recommended rules by itself.
 */
import { MASK_EXAMPLES, MASK_LABELS } from "@/features/sources/rules";
import type { DatabaseRulesInput, PersonalColumn } from "./types";

export type ColumnLevel = "visible" | "masked" | "hidden";

export const columnKey = (column: Pick<PersonalColumn, "schema" | "table" | "column">) => `${column.schema}.${column.table}.${column.column}`;

/** What Everyone gets unless the person changes it: masked for personal data, hidden for a secret. */
export function recommendedLevel(column: PersonalColumn): "masked" | "hidden" {
  return column.level ?? (column.kind === "secret" ? "hidden" : "masked");
}

/** The person's levels, by column key. A column not here keeps its recommended level. */
export type LevelChoices = Readonly<Record<string, ColumnLevel>>;

export function levelOf(choices: LevelChoices, column: PersonalColumn): ColumnLevel {
  return choices[columnKey(column)] ?? recommendedLevel(column);
}

export function chooseLevel(choices: LevelChoices, column: PersonalColumn, level: ColumnLevel): LevelChoices {
  const key = columnKey(column);
  const next = { ...choices };
  if (level === recommendedLevel(column)) delete next[key];
  else next[key] = level;
  return next;
}

export function rulesInput(personal: readonly PersonalColumn[], choices: LevelChoices): DatabaseRulesInput {
  const columns = personal
    .filter((column) => levelOf(choices, column) !== recommendedLevel(column))
    .map((column) => ({ schema: column.schema, table: column.table, column: column.column, level: levelOf(choices, column) }));
  return columns.length > 0 ? { columns } : {};
}

const isSecret = (column: PersonalColumn) => recommendedLevel(column) === "hidden";

/** "4 columns look personal", "1 column looks like a secret", or "4 look personal, 1 like a secret". */
export function personalLabel(columns: readonly PersonalColumn[]): string {
  const secrets = columns.filter(isSecret).length;
  const personal = columns.length - secrets;
  if (secrets === 0) return personal === 1 ? "1 column looks personal" : `${personal} columns look personal`;
  if (personal === 0) return secrets === 1 ? "1 column looks like a secret" : `${secrets} columns look like secrets`;
  return `${personal} look personal, ${secrets} like ${secrets === 1 ? "a secret" : "secrets"}`;
}

/** "Masked for everyone until you change it", or what the choices came to. */
export function personalNote(columns: readonly PersonalColumn[], choices: LevelChoices): string {
  const kept = columns.filter((column) => levelOf(choices, column) === recommendedLevel(column));
  const changed = columns.length - kept.length;
  if (changed === 0) return columns.some(isSecret) ? "Personal ones masked, secrets hidden, until you change them" : "Masked for everyone until you change it";
  const masked = kept.filter((column) => !isSecret(column)).length;
  const hidden = kept.length - masked;
  return [masked ? `${masked} masked` : null, hidden ? `${hidden} hidden` : null, `${changed} changed`].filter(Boolean).join(", ");
}

export const maskLabel = (mask: PersonalColumn["mask"]) => MASK_LABELS[mask];
export const maskSample = (mask: PersonalColumn["mask"]) => MASK_EXAMPLES[mask].masked;

/** The table a source's name defaults to: the database's name in the connection string. */
export function defaultSourceName(database: string): string {
  return database.trim().slice(0, 80) || "Database";
}
