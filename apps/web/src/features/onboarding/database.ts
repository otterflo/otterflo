/**
 * W59's database card: the columns that look personal, masked for everyone unless the person
 * changes one, and what `POST …/onboarding/database/:sourceId/rules` gets
 * (contracts/onboarding.md, "A database"). Only the person's changes are sent: the API masks
 * personal columns and shows the rest by itself.
 */
import { MASK_EXAMPLES, MASK_LABELS } from "@/features/sources/rules";
import type { DatabaseRulesInput, PersonalColumn } from "./types";

export type ColumnLevel = "visible" | "masked" | "hidden";

export const columnKey = (column: Pick<PersonalColumn, "schema" | "table" | "column">) => `${column.schema}.${column.table}.${column.column}`;

/** The person's levels, by column key. A column not here stays masked. */
export type LevelChoices = Readonly<Record<string, ColumnLevel>>;

export function levelOf(choices: LevelChoices, column: PersonalColumn): ColumnLevel {
  return choices[columnKey(column)] ?? "masked";
}

export function chooseLevel(choices: LevelChoices, column: PersonalColumn, level: ColumnLevel): LevelChoices {
  const key = columnKey(column);
  const next = { ...choices };
  if (level === "masked") delete next[key];
  else next[key] = level;
  return next;
}

export function rulesInput(personal: readonly PersonalColumn[], choices: LevelChoices): DatabaseRulesInput {
  const columns = personal
    .filter((column) => levelOf(choices, column) !== "masked")
    .map((column) => ({ schema: column.schema, table: column.table, column: column.column, level: levelOf(choices, column) }));
  return columns.length > 0 ? { columns } : {};
}

/** "4 columns look personal". */
export function personalLabel(count: number): string {
  return count === 1 ? "1 column looks personal" : `${count} columns look personal`;
}

/** "Masked for everyone until you change it", or what the choices came to. */
export function personalNote(personal: readonly PersonalColumn[], choices: LevelChoices): string {
  const changed = personal.filter((column) => levelOf(choices, column) !== "masked").length;
  if (changed === 0) return "Masked for everyone until you change it";
  return `${personal.length - changed} masked, ${changed} changed`;
}

export const maskLabel = (mask: PersonalColumn["mask"]) => MASK_LABELS[mask];
export const maskSample = (mask: PersonalColumn["mask"]) => MASK_EXAMPLES[mask].masked;

/** The table a source's name defaults to: the database's name in the connection string. */
export function defaultSourceName(database: string): string {
  return database.trim().slice(0, 80) || "Database";
}
