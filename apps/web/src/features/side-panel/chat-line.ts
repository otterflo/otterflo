import { HourglassIcon } from "@otterflo/ui/lib/icons";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import type { ChatAbout, ChatWork } from "@/features/chats/chat-work";
import { chatFocusOf, type ChatWithFocus } from "@/features/chats/focus-api";
import { firstName } from "@/features/chats/format";
import { isSharedChat } from "@/features/chats/use-chat-sharing";
import { displayName, fileRole, fileRoleAt, type NodeRole } from "@/features/files/display-name";
import { designOf, skillOf } from "@/features/files/open-node";
import type { RunningRow } from "@/features/runs/running";
import { standingLeadOf, standingState } from "@/features/swarms/standing-lead";
import { standingWord, type StandingState } from "@/features/swarms/words";
import type { Chat } from "@/lib/api/types";
import { getNode, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * What a chat's row says besides its title: whether an agent works on it, whom it waits for, and its
 * second line. Plain functions, for the tests; ./chat-rows.tsx draws what they say.
 */

/** A run going now, as much of it as a chat's row needs. */
export type ChatRun = Pick<RunningRow, "target" | "status" | "waiting" | "startedBy">;

/** How a chat stands, for the person reading. */
export interface ChatStands {
  /** An agent works on it now. */
  working: boolean;
  /** Its run hasn't had its turn yet. */
  queued: boolean;
  /** Whom it waits for: the reader, someone else by their first name, or nobody. */
  waitsFor: "you" | { name: string } | null;
  /** A lead that stays, while it isn't at work itself: it waits for its agents, or it is idle. */
  lead: Extract<StandingState, { kind: "waiting" | "idle" }> | null;
}

/**
 * How a chat stands. `running` is the list of runs, made for the reader (`waiting` is what they can
 * answer), or null while it isn't read. The chat's own status only says that a run waits, never for
 * whom, so nobody is told "for you" because of that.
 */
export function chatStands(chat: Pick<Chat, "id" | "activeRun">, running: readonly ChatRun[] | null, readerId: string): ChatStands {
  const run = running?.find((each) => each.target.chatId === chat.id);
  const lead = standingLeadOf(chat);
  const still: ChatStands = { working: false, queued: false, waitsFor: null, lead: null };
  // A lead counts the cards of the agents it started too.
  if (run?.waiting || (lead?.needsYou ?? 0) > 0) return { ...still, waitsFor: "you" };
  const status = run?.status ?? chat.activeRun?.status;
  if (status === "waiting_approval") return { ...still, waitsFor: run && run.startedBy.userId !== readerId ? { name: firstName(run.startedBy.name) } : null };
  if (status === "running" || status === "queued") return { ...still, working: status === "running", queued: status === "queued" };
  const state = lead ? standingState({ activeRun: status ? ({ id: "", status } as unknown as Chat["activeRun"]) : null }, lead) : null;
  return { ...still, lead: state && (state.kind === "waiting" || state.kind === "idle") ? state : null };
}

export interface ChatLine {
  /** The repo, file, project or team folder it is about. */
  about: ChatAbout | null;
  /** In its place, what someone else wrote last. */
  said: { authorId: string | null; authorName: string; text: string } | null;
  tags: ChangeTag[];
}

/**
 * A chat's second line: null when there is nothing to say, undefined while nobody knows (`work`
 * undefined). With `said`, a chat with other people says what someone else wrote last, and beside
 * that only whom it waits for.
 */
export function chatLine(
  chat: ChatWithFocus,
  work: ChatWork | null | undefined,
  stands: ChatStands,
  { readerId, said = false }: { readerId: string; said?: boolean },
): ChatLine | null | undefined {
  const last = said && isSharedChat(chat) && work?.lastMessage?.text ? work.lastMessage : null;
  const words = last && last.authorId !== readerId ? last : null;
  const tags = standsTags(stands) ?? (words ? [] : changeTags({ merged: work?.pullRequest?.state === "merged", changes: work?.changes }));
  if (work === undefined && tags.length === 0) return undefined;
  const about = words ? null : (work?.about ?? null);
  return about || words || tags.length > 0 ? { about, said: words, tags } : null;
}

/** Whom a chat waits for, or how a lead stands. It says more than what changed, so it is in its place. */
function standsTags({ waitsFor, lead }: ChatStands): ChangeTag[] | null {
  if (waitsFor === "you") return changeTags({ waiting: true });
  if (waitsFor) return [{ tone: "gray", text: `Waiting for ${waitsFor.name}`, icon: HourglassIcon }];
  if (lead) return [{ tone: "gray", text: standingWord(lead), icon: lead.kind === "waiting" ? HourglassIcon : undefined }];
  return null;
}

/** The team folder a chat belongs to: that of what it is about, else the one it works in. */
export function chatTeamId(chat: ChatWithFocus, work: ChatWork | null | undefined): string | null {
  return work?.about?.teamId ?? chatFocusOf(chat)?.teamId ?? null;
}

/** What a chat is about, as the tree shows it. */
export interface AboutShown {
  name: string;
  /** The node whose own icon it has, when someone picked one. */
  nodeId: string | null;
  role: NodeRole | "repo" | "team";
}

/**
 * How the row names what a chat is about. A file inside a design or a skill is that design or skill,
 * and a project's file is its project, as everywhere else. What the tree doesn't have keeps the name
 * the server gave it.
 */
export function aboutShown(about: ChatAbout, tree: TreeState): AboutShown {
  if (about.kind === "repo" || about.kind === "team") return { name: about.name, nodeId: about.nodeId, role: about.kind };
  const node = (about.nodeId ? getNode(tree, about.nodeId) : undefined) ?? nodeAtPath(tree, about.path);
  if (!node) return { name: about.name, nodeId: about.nodeId, role: about.kind === "project" ? "projectFolder" : fileRoleAt(about.name, about.path) };
  const whole = wholeOf(tree, node);
  return { name: displayName(whole, tree), nodeId: whole.id, role: fileRole(whole, tree) };
}

function wholeOf(tree: TreeState, node: TreeNode): TreeNode {
  const folder = designOf(tree, node.id) ?? skillOf(tree, node.id);
  if (folder) return folder;
  const parent = fileRole(node, tree) === "project" && node.parentId ? getNode(tree, node.parentId) : undefined;
  return parent ?? node;
}
