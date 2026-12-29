import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import type { Effort } from '../../runs/lib/effort.js';
import type { PermissionMode } from '../../runs/lib/run-types.js';
import type { StoredAbout } from '../lib/message-about.js';
import { Chat } from './chat.entity.js';

export const MESSAGE_ROLES = ['user', 'assistant', 'tool'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

/**
 * How an agent's message came to be (contracts/agent-runs.md, "Posts and the session"): the agent
 * posted it with post_message, or its run posted nothing and its final answer was posted for it,
 * or it is the report of an agent a chat run started, posted by the API when that agent's run
 * ended (contracts/agent-swarms.md, "A lead that stays"). Agents' messages saved the old way have
 * none (`legacy` to clients).
 */
export const MESSAGE_SOURCES = ['post', 'final_answer', 'report'] as const;
export type MessageSource = (typeof MESSAGE_SOURCES)[number];

/**
 * How a person's message sent while an agent works goes to it (contracts/agent-runs.md, "Messages
 * while a run works"): `steer` reaches the agent after its current step, `follow_up` after its
 * current work. Null for every other message.
 */
export const MESSAGE_DELIVERIES = ['steer', 'follow_up'] as const;
export type MessageDelivery = (typeof MESSAGE_DELIVERIES)[number];

/**
 * Where a message sent while an agent works is: `queued` (the agent doesn't have it yet),
 * `delivered` (it does, or the message started the chat's next run), `removed` (its sender took it
 * back first: left out of every list, history and search).
 */
export const DELIVERY_STATES = ['queued', 'delivered', 'removed'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/**
 * How a message sent while an agent worked was sent: its sender's agent choice and, from a script,
 * its API key. A run it starts later is made from them, as `POST /v1/chats/:chatId/messages` would
 * have made it then: never with a choice the key couldn't make.
 */
export interface MessageSentWith {
  /**
   * `effort`, `planFirst` and `permissionMode` as the message named them (contracts/model-routing.md,
   * "Effort"; contracts/agent-runs.md, "Plan first", "Ask").
   */
  agent: { id: string; model?: { provider: string; id: string }; where?: string; myFiles?: boolean; effort?: Effort; planFirst?: boolean; permissionMode?: PermissionMode } | null;
  /** The workspace API key it came with; null when its sender was signed in. */
  apiKey: { id: string; name: string } | null;
  /** When it was sent, once the agent has it: its place in the chat is when that was (`created_at`). */
  at?: string;
}

/** A report's agent, its run and how that run ended (contracts/product-api.md, "Chats"). */
export interface MessageReport {
  /** The agent's handle: its task's ID, `DEV-13`. */
  helper: string;
  /** The agent's run this reports on (one report per run). */
  runId: string;
  status: 'finished' | 'failed' | 'stopped';
  task: { id: string; title: string; team: string };
}

export interface MessageAttachment {
  nodeId: string;
  /**
   * The share root the file was in when it was attached, so readers who can't open that folder
   * get the attachment hidden (contracts/chat-sharing.md). Missing on messages from before sharing.
   */
  rootId?: string;
  /**
   * A chat file (pasted or dropped into this chat): its name, size and type when it was sent, so
   * readers' clients show it without a tree. It is in the chat's own root, which every reader of
   * the chat can open (contracts/chat-sharing.md).
   */
  chatFile?: { name: string; size: number | null; mediaType: string | null };
  /**
   * A file from its author's own My files (contracts/product-api.md, "Runs and My files"): its
   * name, size and type when it was sent. Only its author opens it; other readers see it hidden,
   * as "<Person>'s files".
   */
  myFile?: { name: string; size: number | null; mediaType: string | null };
  /**
   * The file the message is about, which its sender didn't attach (contracts/product-api.md, "What
   * a message is about"): added here so all that reads attachments has it too. A reader who can't
   * open it isn't told there was one.
   */
  about?: true;
}

/** The agent that wrote a message, as in change events: `{ id: "claude-code", name: "Claude Code" }`. */
export interface AgentRef {
  id: string;
  name: string;
}

@Entity({ name: 'chat_messages' })
@Index(['chatId', 'createdAt'])
@Check(`"role" IN (${MESSAGE_ROLES.map((role) => `'${role}'`).join(', ')})`)
// Named as its migration made it (1796509000000-SwarmReportsAndCommentRuns): the naming strategy's
// own name for this expression would cut the table's name to fit Postgres's 63 characters.
@Check('chk_chat_messages_source_in_post_final_answer_report', `"source" IS NULL OR "source" IN (${MESSAGE_SOURCES.map((source) => `'${source}'`).join(', ')})`)
@Check('chk_chat_messages_delivery_in_steer_follow_up', `"delivery" IS NULL OR "delivery" IN (${MESSAGE_DELIVERIES.map((delivery) => `'${delivery}'`).join(', ')})`)
@Check('chk_chat_messages_delivery_state_in_queued_delivered_removed', `"delivery_state" IS NULL OR "delivery_state" IN (${DELIVERY_STATES.map((state) => `'${state}'`).join(', ')})`)
@Index('idx_chat_messages_queued', ['chatId', 'createdAt'], { where: `"delivery_state" = 'queued'` })
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  role: MessageRole;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  attachments: MessageAttachment[];

  /**
   * What a person's message is about (contracts/product-api.md, "What a message is about"): the
   * thing they had in view or pointed at, with what tells who sees it. Null when it doesn't say, and
   * on every agent's message.
   */
  @Column({ type: 'jsonb', nullable: true })
  about: StoredAbout | null;

  /**
   * Whether a person sent it for the people in the chat, with no agent answering (`answer: false`;
   * contracts/product-api.md, "A message for people only"). Null on every other message.
   */
  @Column({ type: 'boolean', nullable: true })
  forPeople: boolean | null;

  /** The author's display name when the message was written. */
  @Column({ type: 'text' })
  authorName: string;

  /** Set when an agent wrote the message for the person. */
  @Column({ type: 'jsonb', nullable: true })
  authorAgent: AgentRef | null;

  /**
   * For an agent's message: the share roots its run had used before it; for GitHub's news about a
   * pull request, and for what Otterflo is asked to fix in a repo, the one the repo is mounted in; for
   * what a comment asks an agent, the one its file is in; for a routine's about changes in its folder,
   * that folder's; for the answer to an agent's card, what its run had used. A reader who can't open
   * one of them gets the message hidden (contracts/chat-sharing.md). Null for what a person wrote.
   */
  @Column({ type: 'uuid', array: true, nullable: true })
  sourceRoots: string[] | null;

  /**
   * For an agent's message, and the answer to its card: the data sources its run had looked at before it, as
   * `<sourceId>:<audienceId>` (`:default` for the default audience). Null on messages from before
   * this was recorded, which count as every source their person can query now.
   */
  @Column({ type: 'text', array: true, nullable: true })
  sourceUses: string[] | null;

  /**
   * For an agent's message: the app accounts its run had used before it (contracts/chat-sharing.md,
   * "Plugins"). A reader who couldn't use one of them gets the message hidden.
   */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  pluginUses: string[];

  /**
   * The chats an agent's message quoted: an answer opened as a chat (contracts/search.md, "Open as
   * chat"). A reader who can't read one of them gets the message hidden, as "another chat"
   * (contracts/chat-sharing.md, "Hidden parts"). Empty for every other message.
   */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  sourceChats: string[];

  /** An agent's post or final answer; null for people's messages and agents' messages saved the old way. */
  @Column({ type: 'text', nullable: true })
  source: MessageSource | null;

  /** For a post or final answer: the model of the run that wrote it. */
  @Column({ type: 'jsonb', nullable: true })
  model: { provider: string; id: string } | null;

  /** For a report (`source` `report`): its agent, its run and how that run ended. Null otherwise. */
  @Column({ type: 'jsonb', nullable: true })
  report: MessageReport | null;

  /** For a report: the run it reports on, unique among reports, so each run's report is kept once. */
  @Index('uq_chat_messages_report_run_id', { unique: true, where: '"report_run_id" IS NOT NULL' })
  @Column({ type: 'uuid', nullable: true })
  reportRunId: string | null;

  /** A person's message sent while an agent worked: how it goes to the agent. Null otherwise. */
  @Column({ type: 'text', nullable: true })
  delivery: MessageDelivery | null;

  /** With `delivery`: whether the agent has it yet. Null otherwise. */
  @Column({ type: 'text', nullable: true })
  deliveryState: DeliveryState | null;

  /** With `delivery`: how it was sent, for a run it starts later. Null otherwise. */
  @Column({ type: 'jsonb', nullable: true })
  sentWith: MessageSentWith | null;

  /**
   * A message sent while an agent worked that started a later run, with the messages before it:
   * that run. Its attachments go to that run as its start message's do.
   */
  @Index('idx_chat_messages_started_run_id', { where: '"started_run_id" IS NOT NULL' })
  @Column({ type: 'uuid', nullable: true })
  startedRunId: string | null;

  /**
   * The run this message started (a person's message) or came from (an agent's). A message sent
   * while an agent works names the run it went into; one held for the chat's next run, none.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'uuid' })
  chatId: string;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The person the message is from (or for, when an agent wrote it). */
  @Column({ type: 'uuid', nullable: true })
  authorUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author?: Relation<User>;
}
