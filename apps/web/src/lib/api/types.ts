/**
 * Product API types, from contracts/product-api.md. Times are ISO 8601 strings.
 */
import type { Effort } from "@/lib/effort";
import type { View } from "@/lib/theme/view";

export type WorkspaceRole = "owner" | "admin" | "member";

export interface User {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

/** A workspace as listed in `GET /v1/me`. */
export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  /** The avatar's absolute URL (`…/avatar?v=…`), set in onboarding; null shows the initial. Older servers leave it out. */
  logo?: string | null;
  /** The brand color, `#RRGGBB`; null when unset. */
  color?: string | null;
  /** When the person last made a request in the workspace, for the picker (W90). Older servers leave it out. */
  lastActiveAt?: string | null;
  /** Set while the server's admins have suspended it (contracts/product-api.md, "Suspended workspaces"). Older servers leave it out. */
  suspended?: { since: string } | null;
}

export interface Me {
  user: User;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  /** One of the server's admins, who see Settings › Server › Scoreboard. Older servers leave it out. */
  serverAdmin?: boolean;
  /** `detailed` while they have "More detail" on; screens read it with `useView` (lib/theme/view.ts). Older servers leave it out. */
  view?: View;
}

export interface Workspace extends WorkspaceSummary {
  createdAt: string;
}

export interface CreateWorkspaceInput {
  name: string;
  slug?: string;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: WorkspaceRole;
}

/** The six team colors; packages/ui `team-colors` maps each to its gradient. */
export type TeamColor = "indigo" | "violet" | "magenta" | "red" | "orange" | "saffron";

export interface Team {
  id: string;
  name: string;
  /** The prefix of the team's task IDs: `MKT` in `MKT-12` (contracts/tasks-api.md). */
  key: string;
  color: TeamColor;
  /**
   * What the team is: `home`, `megaphone`, `chart` and so on (contracts/product-api.md). The API
   * gives every team one; its icon and its colors go by it (features/icons/team-look.ts).
   */
  icon: string;
  /**
   * The teamspace's own icon (contracts/icons-and-design-links.md, "Teamspaces"): an emoji,
   * `icon:<name>:<color>` or `upload:<id>`; null for the default, the icon of what it is. Older
   * servers leave it out.
   */
  customIcon?: string | null;
  /** The team's folder: its share root in the storage service. */
  rootId: string;
  /** General is the team every member belongs to. */
  isGeneral: boolean;
  memberCount: number;
  /** Whether the caller belongs to the team. */
  isMember: boolean;
}

export interface CreateTeamInput {
  name: string;
  color: TeamColor;
}

export interface UpdateTeamInput {
  name?: string;
  color?: TeamColor;
  /** The teamspace's own icon, or null for the default (anyone who can open the teamspace). */
  customIcon?: string | null;
}

/** `POST /v1/workspaces/:id/storage-token` (contracts/access-token.md). */
export interface StorageToken {
  token: string;
  expiresAt: string;
  storageUrl: string;
  /** The person's own My files, which a signed-in session's token names (contracts/product-api.md, "My files and From chats"). */
  myFilesRootId?: string | null;
}

export interface Chat {
  id: string;
  workspaceId: string;
  title: string | null;
  createdBy: string;
  /** The agent that answers here: the last one a message named; null for the workspace's default. */
  agentId?: string | null;
  /** The effort the last message named (contracts/model-routing.md); null or left out: the defaults. */
  effort?: Effort | null;
  /** The run going in the chat, in the list (`GET /v1/workspaces/:id/chats`); older servers leave it out. */
  activeRun?: { id: string; status: "queued" | "running" | "waiting_approval" } | null;
  /** The caller's access (contracts/chat-sharing.md); servers without sharing leave it out. */
  access?: "owner" | "reply" | "view";
  /** People it is shared with, not counting its creator. */
  memberCount?: number;
  /** Pinned by the caller, at the top of their lists. Older servers leave it out: not pinned. */
  pinned?: boolean;
  /** Archived by the caller: out of their lists, in Archived. Older servers leave it out. */
  archived?: boolean;
  /** Whether the caller may delete it for everyone: its creator, owners and admins. Older servers leave it out. */
  canDelete?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateChatInput {
  title?: string;
}

export type MessageRole = "user" | "assistant" | "tool";

/** An agent acting for a person, as on versions and change events. */
export interface AgentRef {
  id: string;
  name: string;
}

export interface MessageAuthor {
  userId: string | null;
  agent: AgentRef | null;
  name: string;
}

export interface MessageAttachment {
  nodeId: string;
  /** A chat file (pasted or dropped into the chat): read it with the chat's files token. */
  chatFile?: ChatFile;
  /** For its author: a file from their own My files (hidden from every other reader). */
  myFile?: ChatFile;
}

/** A file pasted or dropped into a chat, kept in the chat's own private root (contracts/product-api.md). */
export interface ChatFile {
  name: string;
  size: number | null;
  mediaType: string | null;
}

/** `POST /v1/chats/:chatId/files-token`. */
/** A chat in From chats: one folder of the view inside My files (contracts/product-api.md, "From chats"). */
export interface FromChatsChat {
  chatId: string;
  title: string | null;
  /** The title, "New chat" without one, numbered when titles repeat. */
  folderName: string;
  rootId: string;
  updatedAt: string;
  /** Whether the token names its root (the 100 newest); an older one opens with the chat's own files token. */
  inToken: boolean;
}

/** `POST /v1/workspaces/:id/from-chats-token`: the chats with files the person reads, and a read-only token for them. */
export interface FromChatsToken extends StorageToken {
  chats: FromChatsChat[];
}

export interface ChatFilesToken extends StorageToken {
  /** The chat's files root: the parent to upload into. */
  rootId: string;
  /** Whether it can add files (the creator and reply members). */
  write: boolean;
}

/** An attachment in a folder the reader can't open (contracts/chat-sharing.md, "Hidden parts"). */
export interface HiddenAttachment {
  hidden: true;
  /** The folder's name; null for an attachment saved before sharing existed. */
  name: string | null;
}

export interface Message {
  id: string;
  chatId: string;
  role: MessageRole;
  content: string;
  attachments: Array<MessageAttachment | HiddenAttachment>;
  author: MessageAuthor;
  /** The run a person's message started, or the run an agent's message came from. */
  runId?: string | null;
  createdAt: string;
  /** In a shared chat: an agent's message the reader can't see. `content` is then "". */
  hidden?: boolean;
  /** The folders a hidden message drew on, by name. */
  sources?: string[];
  /** The data sources a hidden message drew on, queried as an audience more open than the reader's. */
  dataSources?: string[];
  /** The app accounts a hidden message drew on, which the reader couldn't use. */
  plugins?: string[];
  /**
   * How an agent's message came to be (contracts/agent-runs.md, "Posts and the session"): `post`,
   * `final_answer` (its run posted nothing), `legacy` (saved the old way), or `report` (an agent a
   * chat run started, reporting how its run ended). Null for people's.
   */
  source?: "post" | "final_answer" | "legacy" | "report" | null;
  /** For a post or final answer: the model of the run that wrote it. */
  model?: { provider: string; id: string } | null;
  /** On a report (`source: "report"`, contracts/agent-swarms.md, "A lead that stays"); null on every other message. */
  report?: MessageReport | null;
  /**
   * A message sent while an agent worked in the chat (contracts/agent-runs.md, "Messages while a run
   * works"): `steer` reaches the agent after its current step, `follow_up` after its current work.
   * `queued` until the agent has it. Null (or missing, on an older server) for every other message.
   */
  delivery?: MessageDelivery | null;
  /**
   * On an agent's message in a page of the chat: the reader's own Good answer (`up`) or Bad answer
   * (`down`), null for none (contracts/product-api.md, "Rating an answer"). Older servers leave it out.
   */
  myRating?: MessageRating | null;
  /**
   * What a person's message was about (contracts/product-api.md, "What a message is about"). Null when
   * it doesn't say, and on every agent's message; older servers leave it out.
   */
  about?: MessageAboutRead | null;
}

/** Good answer or Bad answer, each person's own. */
export type MessageRating = "up" | "down";

/** How a message sent while an agent worked reaches it, and whether it has. */
export interface MessageDelivery {
  mode: "steer" | "follow_up";
  state: "queued" | "delivered";
}

/**
 * A report's own facts: which agent (its task's ID), which of its runs, how that run ended and its
 * task. A reader who couldn't see that agent's task, or open what its run used, gets only the team.
 */
export type MessageReport =
  | { hidden?: false; helper: string; runId: string; status: "finished" | "failed" | "stopped"; task: { id: string; title: string; team: string } }
  | { hidden: true; team: string };

/** What a message can be about (contracts/product-api.md, "What a message is about"). */
export type MessageAboutKind =
  | "node"
  | "task"
  | "project"
  | "routine"
  | "account"
  | "database"
  | "table"
  | "repo"
  | "pull"
  | "branch"
  | "chat"
  | "approval"
  | "guide";

/** A part of it that was pointed at: a line, a layer, a row. */
export interface MessageAboutPart {
  kind: string;
  /** The words on the chip: one line, at most 200 characters. */
  label: string;
  /** What the agent's tools take for it. */
  id?: string;
  /** What it is in: its artboard, its heading. */
  in?: { id?: string; label?: string };
  /** "line 14 to 20". */
  place?: string;
  /** What stands there now, at most 2,000 characters. */
  text?: string;
  version?: number;
  /** For a change: the version before it. */
  fromVersion?: number;
}

/** What a message is about: the thing in view, or the parts of it that were pointed at (at most 10). */
export interface MessageAbout {
  kind: MessageAboutKind;
  id: string;
  parts?: MessageAboutPart[];
}

/**
 * What a message was about, as it reads back. `name` is what the thing was called then; `nodeId` the
 * file or folder it is, or the one behind a task or a project, which is among the attachments too. A
 * reader who couldn't open the thing gets only that something is hidden: nothing on screen may hint at it.
 */
export type MessageAboutRead =
  | { hidden?: false; kind: MessageAboutKind; id: string; name: string; nodeId: string | null; parts: MessageAboutPart[] }
  | { hidden: true };

export interface PostMessageInput {
  content: string;
  attachments?: MessageAttachment[];
  /** Only where the agent settings' `messageFields` lists it: older servers refuse fields they don't know. */
  about?: MessageAbout;
  /** `false`: for the chat's people, so no agent answers. Never with `agent`, and only where `messageFields` lists it. */
  answer?: false;
  /**
   * Starts a run with this agent; it becomes the chat's agent (contracts/agent-runs.md). `where`
   * sends this message's run to a remote runner (contracts/remote-runners.md); the chat keeps the agent, not where.
   */
  agent?: {
    id: string;
    model?: { provider: string; id: string };
    where?: "auto" | "machine" | `runner:${string}` | `mac:${string}` | `server:${string}`;
    /** Let the run read the sender's own My files, read-only (contracts/product-api.md, "Runs and My files"). */
    myFiles?: boolean;
    /** How hard the built-in agent thinks; the chat keeps it for later messages (contracts/model-routing.md). */
    effort?: Effort;
    /** The run plans first: no changes until the sender approves its plan (contracts/agent-runs.md, "Plan first"). Sent only when on. */
    planFirst?: boolean;
    /** Ask before each change (contracts/agent-runs.md, "Permission mode"). Auto, the default, is never sent. */
    permissionMode?: "ask";
  };
}

export type InvitationRole = "admin" | "member";

/** `POST /v1/workspaces/:id/invitations`. */
export interface CreateInvitationInput {
  email: string;
  role: InvitationRole;
  /** Teams the invitee joins on accepting, besides General. */
  teamIds?: string[];
}

export interface Invitation {
  id: string;
  email: string;
  role: InvitationRole;
  teamIds: string[];
  status: "pending" | "accepted" | "rejected" | "canceled";
  expiresAt: string;
  invitedBy: { userId: string; name: string };
}

/** An approval as listed for the Inbox (contracts/agent-runs.md). Only what the shell reads. */
export interface ApprovalSummary {
  id: string;
  runId: string;
  title: string;
  status: "pending" | "allowed" | "denied" | "canceled";
  createdAt: string;
}

/** Sign-in methods the API offers besides email and password (`GET /v1/auth/providers`). Older servers leave `microsoft` out. */
export interface AuthProviders {
  google: boolean;
  microsoft: boolean;
}

/** The desktop app's sign-in (contracts/desktop.md, "Signing in"): what Continue sends. */
export interface CreateDesktopGrantInput {
  /** The app's PKCE challenge (S256). */
  challenge: string;
  /** The Mac's name, as the app sent it. */
  device: string;
}

/** A single-use code for the app, valid for 2 minutes. */
export interface DesktopGrant {
  code: string;
  expiresAt: string;
}

/** An API key as listed (no secret). */
export interface ApiKeySummary {
  id: string;
  name: string | null;
  createdAt: string;
}

/** A newly created API key. `key` (`ofk_…`) is shown once. */
export interface CreatedApiKey extends ApiKeySummary {
  key: string;
}

export interface CreateApiKeyInput {
  name: string;
}
