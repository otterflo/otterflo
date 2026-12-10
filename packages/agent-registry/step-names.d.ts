/** A step's tool, as its events name it: `{ name: "get_task", server: "otterflo" }`, `{ name: "read", server: "sandbox" }`. */
export interface StepTool {
  readonly name: string;
  readonly server: string;
}

/** What a step's name is made from: its tool, the agent's title, and what it acted on when known. */
export interface StepFacts {
  readonly tool: StepTool;
  /** The agent's own title: "Read Q4 roadmap.md", "Search the web for \"launch videos\"". */
  readonly title?: string | null;
  /** The tool's input, when a server sends it. */
  readonly input?: Readonly<Record<string, unknown>> | null;
  /** The workspace paths it acted on (`/Marketing/brand.md`), mapped by the runner. */
  readonly paths?: readonly string[] | null;
  /** What came of it: "Saved version 4", "12 tasks", "Exited with code 1". */
  readonly summary?: string | null;
  readonly status?: string;
  /** What it saved, when its run said (generate_image's `action.done`): the file and its media type. */
  readonly saved?: { readonly path: string; readonly mediaType?: string | null } | null;
}

/** A part of a name that opens something: a workspace file or folder (`path`), or a task (`taskId`). */
export interface NameItem {
  readonly text: string;
  readonly path?: string;
  readonly taskId?: string;
}

/** A name, in parts: words, and the files, folders and tasks in it. */
export type NamePart = string | NameItem;

/** "Alex" → "alex". */
export declare function lowerFirst(text: string): string;
/** "once", "twice", "3 times". */
export declare function times(count: number): string;
/** "/Marketing/campaigns/plan.md" → "plan.md"; "/" → "your workspace". */
export declare function pathName(path: string): string;
/** What a step's tool does (`read`, `write`, `get_task`, `websearch`…): steps of one kind in a row group together. */
export declare function stepKind(tool: StepTool): string;
/** TodoWrite, update_plan and the like: no row of their own, they move the plan line. */
export declare function isPlanTool(tool: StepTool): boolean;
/** "Use the Notion API" → "Used the Notion API", where the first word is a verb it knows. */
export declare function pastTense(text: string): string;
/** The parts' text, without links. */
export declare function partsText(parts: readonly NamePart[]): string;
/** One step's name: `live` while it runs ("Reading brand.md"), `done` once it ended ("Read brand.md"). */
export declare function stepName(step: StepFacts, tense?: "live" | "done"): NamePart[];
/** One step's name as plain text; `live` by default, as the Running list says it. */
export declare function stepLine(step: StepFacts, tense?: "live" | "done"): string;
/** Steps of one kind in a row, once done: "Read 3 files", "Searched the web 3 times". */
export declare function groupName(steps: readonly StepFacts[]): string;
/** The step an agent is on among several of one kind it started at once ("Reading page 4 of 10"); null for kinds that don't count. */
export declare function countedName(tool: StepTool, index: number, count: number): string | null;
