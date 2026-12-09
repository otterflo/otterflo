import type { SkillScope } from "./types";

/** New skill's address: where it goes (`?scope=team&teamId=…`), and a chat to start from. */
export interface NewSkillSearch {
  scope?: SkillScope;
  teamId?: string;
  projectId?: string;
  /** "Or start from a chat that went well": the chat whose agent drafts it. */
  chat?: string;
}

const SCOPES: readonly SkillScope[] = ["workspace", "team", "project", "personal"];
const text = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length < 200 ? value : undefined);

export function validateNewSkillSearch(search: Record<string, unknown>): NewSkillSearch {
  const scope = SCOPES.find((item) => item === search.scope);
  return { scope, teamId: text(search.teamId), projectId: text(search.projectId), chat: text(search.chat) };
}
