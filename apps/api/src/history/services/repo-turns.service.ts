import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type BranchWork, pushWithoutTurn, readBranchWork } from '../../chats/lib/branch-work.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { isHiddenPath, type Reader } from '../../files-home/lib/changes.js';
import { branchOwner, changeTitle } from '../../files-home/lib/repo-changes.js';
import { RepoChangesService } from '../../files-home/services/repo-changes.service.js';
import type { UndoState } from '../../git-changes/lib/change-types.js';
import { currentUndo } from '../../git-changes/lib/undo.js';
import type { HistoryRepoChangeDto, HistoryRunDto, RepoChangeUndo } from '../dto/history.dto.js';
import { exactly, type HistoryMarks, type TimeMark } from '../lib/cursor.js';
import { type Listed, nothing, type Source } from '../lib/page.js';

/** Turns read at a time, and how often for one page: a reader can have few conversations of their own among many. */
const TURNS_AT_ONCE = 200;
const LOOKS = 5;
/** One look at pushes is more than a page: each of their branches has an entry, the push itself or the turns it took along. */
const LOOKS_AT_PUSHES = 1;
/** A turn's newest commits looked at for one that says what it did. */
const SUBJECTS = 5;
/** The repos in the share roots `$2` names. Not a join: Postgres can misjudge how much one leaves, and then sorts every turn there is to find the newest. */
const MOUNTS_ASKED = `ANY(ARRAY(SELECT m."id" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE t."root_id" = ANY($2::uuid[])))`;

export interface TurnsQuestion {
  workspaceId: string;
  reader: Reader;
  /** The share roots asked about, every one of them the reader's to open. */
  roots: ReadonlySet<string>;
  from: Pick<HistoryMarks, 'turns' | 'pushed' | 'unreported'>;
  limit: number;
}

/** A turn in one repo, or a push nobody reported a turn for (`turn` null), and its branch as the reader may know it. */
export interface FoundTurn {
  id: string;
  runId: string;
  turn: number | null;
  at: string;
  branch: BranchWork;
}

/** Turns in the three lists they are read as: those of conversations the reader can read, everyone else's, and pushes without one. */
export interface TurnLists {
  turns: Source<FoundTurn, TimeMark>;
  pushed: Source<FoundTurn, TimeMark>;
  unreported: Source<FoundTurn, TimeMark>;
}

interface TurnRow {
  id: string;
  branch_id: string;
  chat_id: string | null;
  run_id: string;
  turn: number | null;
  at: string;
  /** Only on a push: no turn stands for it. */
  alone?: boolean;
}

interface DetailRow {
  id: string;
  additions: number;
  deletions: number;
  files: number;
  commit_count: number;
  pushed: boolean;
  subjects: unknown[];
}

/**
 * What agents changed in repos, for History (contracts/product-api.md, "History", "Repos"): turn by
 * turn, in the team folders the reader can open. Who may know of which is `readBranchWork`'s rule,
 * as on Files Home and on a chat's row: every turn of a conversation the reader can read, from when it
 * ended, and of any other only what reached GitHub, from when it did.
 */
@Injectable()
export class RepoTurnsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly repoChanges: RepoChangesService,
  ) {}

  /** The newest turns after each list's mark the reader may know of. */
  async find(question: TurnsQuestion): Promise<TurnLists> {
    const [turns, pushed, unreported] = await Promise.all([
      this.list(question, question.from.turns, LOOKS, (from) => this.turnsBy('created_at', question, from), (branch) => branch.readable),
      this.list(question, question.from.pushed, LOOKS, (from) => this.turnsBy('pushed_at', question, from), (branch) => !branch.readable),
      this.list(question, question.from.unreported, LOOKS_AT_PUSHES, (from) => this.pushes(question, from), () => true),
    ]);
    return { turns, pushed, unreported };
  }

  /** Those turns for the answer. `runs` has theirs. */
  async describe(readerId: string, found: readonly FoundTurn[], runs: ReadonlyMap<string, HistoryRunDto>): Promise<HistoryRepoChangeDto[]> {
    const ids = found.flatMap((each) => (each.turn === null ? [] : [each.id]));
    const [details, undos, chats] = await Promise.all([this.details(ids), this.undos(ids), this.repoChanges.chats(found.map((each) => each.branch))]);
    return found.flatMap(({ id, runId, turn, at, branch }) => {
      const run = runs.get(runId);
      if (!run) return [];
      const kept = details.get(id);
      const owner = branchOwner(branch, branch.chatId ? chats.get(branch.chatId) : undefined, readerId);
      const undo = undos.get(id) ?? null;
      const subjects = (kept?.subjects ?? []).filter((subject): subject is string => typeof subject === 'string').reverse();
      return [
        {
          id,
          branchId: branch.id,
          runId: branch.readable ? runId : null,
          turn: branch.readable ? turn : null,
          mountId: branch.mountId,
          repo: branch.repo,
          name: branch.name,
          path: branch.path,
          teamId: branch.teamId,
          nodeId: branch.nodeId,
          branch: owner.kind === 'theirs' ? null : branch.branch,
          title: changeTitle({ pullTitle: branch.pullRequest?.title ?? null, subjects, branch: branch.branch, repoName: branch.name, owner }),
          agent: run.agent,
          person: run.person,
          routine: run.routine,
          chatId: owner.kind === 'own' ? branch.chatId : null,
          added: kept?.additions ?? null,
          removed: kept?.deletions ?? null,
          files: kept?.files ?? null,
          commits: kept?.commit_count ?? null,
          pushed: kept?.pushed ?? true,
          // An undo that is on its way or got stuck is between its person and the agent. One that is done is on GitHub, as the turn is.
          undo: branch.readable || undo === 'done' ? undo : null,
          pullRequest: branch.pullRequest,
          at: new Date(at).toISOString(),
        },
      ];
    });
  }

  /** One list from its mark on, without the turns the reader may not know of (`mine` says which of the rest are this list's). */
  private async list(
    question: TurnsQuestion,
    from: TimeMark | null,
    looks: number,
    read: (from: TimeMark) => Promise<TurnRow[]>,
    mine: (branch: BranchWork) => boolean,
  ): Promise<Source<FoundTurn, TimeMark>> {
    if (!from) return nothing();
    const found: Array<Listed<FoundTurn, TimeMark>> = [];
    let mark = from;
    for (let look = 0; look < looks && found.length < question.limit; look += 1) {
      const rows = await read(mark);
      const possible = rows.filter((row) => row.alone !== false);
      const branches = possible.length ? await this.branches(question, possible) : new Map<string, BranchWork>();
      for (const row of possible) {
        const branch = branches.get(row.branch_id);
        if (!branch || !mine(branch)) continue;
        found.push({ at: Date.parse(row.at), mark: { at: row.at, id: row.id }, item: { id: row.id, runId: row.run_id, turn: row.turn, at: row.at, branch } });
      }
      if (rows.length < TURNS_AT_ONCE) return { from, found, stopped: null };
      const last = rows.at(-1)!;
      mark = { at: last.at, id: last.id };
    }
    return { from, found, stopped: { at: Date.parse(mark.at), mark } };
  }

  /** The branches of these turns the reader may know of. */
  private async branches({ workspaceId, reader }: TurnsQuestion, rows: readonly TurnRow[]): Promise<Map<string, BranchWork>> {
    const query = (sql: string, params: unknown[]) => this.dataSource.query(sql, params);
    const readable = await readableChats(query, workspaceId, reader.userId, rows.flatMap((row) => row.chat_id ?? []));
    const branches = await readBranchWork(query, {
      workspaceId,
      rootIds: [...reader.roots],
      readableChatIds: [...readable],
      of: { branchIds: [...new Set(rows.map((row) => row.branch_id))] },
    });
    return new Map(branches.filter((branch) => !isHiddenPath(branch.path)).map((branch) => [branch.id, branch]));
  }

  private turnsBy(column: 'created_at' | 'pushed_at', { workspaceId, roots }: TurnsQuestion, from: TimeMark): Promise<TurnRow[]> {
    return this.dataSource.query(
      `SELECT g."id", g."branch_id", g."chat_id", g."run_id", g."turn", ${exactly(`g."${column}"`)} AS "at"
       FROM "git_turn_changes" g
       WHERE g."workspace_id" = $1 AND g."mount_id" = ${MOUNTS_ASKED} AND g."${column}" <= $3::timestamptz AND (g."${column}", g."id") < ($3::timestamptz, $4::uuid)
       ORDER BY g."${column}" DESC, g."id" DESC LIMIT ${TURNS_AT_ONCE}`,
      [workspaceId, [...roots], from.at, from.id],
    );
  }

  /** Each branch's last push, and whether it stands alone: with turns on record, those are the entries. */
  private pushes({ workspaceId, roots }: TurnsQuestion, from: TimeMark): Promise<TurnRow[]> {
    return this.dataSource.query(
      `SELECT p."id", p."id" AS "branch_id", p."chat_id", p."last_run_id" AS "run_id", NULL::int AS "turn", ${exactly('p."pushed_at"')} AS "at", (${pushWithoutTurn('p')}) AS "alone"
       FROM (
         SELECT b."id", b."chat_id", b."last_run_id", b."pushed_at", b."pushed_sha" FROM "github_task_branches" b
         WHERE b."workspace_id" = $1 AND b."mount_id" = ${MOUNTS_ASKED} AND b."last_run_id" IS NOT NULL AND (b."pushed_at", b."id") < ($3::timestamptz, $4::uuid)
         ORDER BY b."pushed_at" DESC, b."id" DESC LIMIT ${TURNS_AT_ONCE}
       ) p ORDER BY p."pushed_at" DESC, p."id" DESC`,
      [workspaceId, [...roots], from.at, from.id],
    );
  }

  private async details(turnIds: readonly string[]): Promise<Map<string, DetailRow>> {
    if (!turnIds.length) return new Map();
    const rows: DetailRow[] = await this.dataSource.query(
      `SELECT g."id", g."additions", g."deletions", g."commit_count", g."pushed_at" IS NOT NULL AS "pushed",
              jsonb_array_length(g."files") + COALESCE((g."more_files"->>'count')::int, 0) AS "files",
              jsonb_path_query_array(g."commits", '$[last - ${SUBJECTS - 1} to last].subject') AS "subjects"
       FROM "git_turn_changes" g WHERE g."id" = ANY($1::uuid[])`,
      [turnIds],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Where the undo of each of these turns stands, for those somebody asked to undo. */
  private async undos(turnIds: readonly string[]): Promise<Map<string, RepoChangeUndo>> {
    if (!turnIds.length) return new Map();
    const rows: Array<{ id: string; state: UndoState; created_at: Date }> = await this.dataSource.query(
      `SELECT g."id", u."state", u."created_at" FROM "git_turn_undos" u
       JOIN "git_turn_changes" g ON g."run_id" = u."run_id" AND g."turn" = u."turn" AND g."mount_id" = u."mount_id"
       WHERE g."id" = ANY($1::uuid[])`,
      [turnIds],
    );
    const asked = new Map<string, Array<{ state: UndoState; createdAt: Date }>>();
    for (const row of rows) asked.set(row.id, [...(asked.get(row.id) ?? []), { state: row.state, createdAt: new Date(row.created_at) }]);
    return new Map(
      [...asked].map(([id, undos]) => {
        const { state } = currentUndo(undos)!;
        // Moot: the changes were gone with their copy before the undo came to them. Gone is gone.
        return [id, state === 'moot' ? 'done' : state];
      }),
    );
  }
}
