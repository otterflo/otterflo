import { EVERYTHING, type HistoryFilter } from "./address";

/*
 * What History says about its filters. `folder` is the name of the folder that was chosen: a team's,
 * or Private.
 */

export const isFiltered = ({ who, team }: HistoryFilter): boolean => who !== EVERYTHING.who || team !== EVERYTHING.team;

/** "Agents in Marketing", for a page whose side panel is closed. */
export function filterWords({ who }: HistoryFilter, folder: string | null): string {
  if (who === "everyone") return folder ?? "Everyone";
  const whose = who === "agents" ? "Agents" : "People";
  return folder ? `${whose} in ${folder}` : whose;
}

/** For a filter that finds nothing. `looked`: only so far back, and there is more. */
export function nothingWords({ who }: HistoryFilter, folder: string | null, looked: boolean): string {
  const when = looked ? "lately" : "yet";
  if (who === "everyone") return folder ? `Nothing changed in ${folder} ${when}` : `Nothing has changed ${when}`;
  return `No changes by ${who}${folder ? ` in ${folder}` : ""} ${when}`;
}
