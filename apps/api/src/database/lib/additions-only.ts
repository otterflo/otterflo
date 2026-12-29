// Whether migrations only add to the database, so the frozen version (FROZEN_TAG in
// .github/workflows/frozen-database.yml) keeps running on it, and going back to it is a deploy and
// nothing else. It reads their SQL as text and knows what an addition looks like: anything else,
// and anything it can't read, it refuses. Only its spec uses it.

/** What a migration sends the database going up, in order. */
export interface Migration {
  file: string;
  sql: string[];
}

export interface Refusal {
  file: string;
  statement: string;
  why: string;
}

/**
 * The statements the frozen version could trip over. The migrations come in the order they run: what
 * one adds is the next one's to change. `deletesFrom` is every table the frozen version's deletes
 * reach, when that's known; without it, it could be any.
 */
export function refusals(migrations: Migration[], deletesFrom?: readonly string[]): Refusal[] {
  const additions = new Additions(deletesFrom);
  const refused: Refusal[] = [];
  for (const { file, sql } of migrations) {
    for (const text of sql) {
      const refuse = (statement: string, why: string) => refused.push({ file, statement: statement.replace(/\s+/g, ' ').trim(), why });
      const statements = orUnread(() => split(tokens(text), ';'));
      if (!statements) refuse(text, UNREAD);
      for (const statement of statements ?? []) {
        for (const why of orUnread(() => additions.against(statement)) ?? [UNREAD]) refuse(text.slice(statement[0]!.from, statement.at(-1)!.to), why);
      }
    }
  }
  return refused;
}

const UNREAD = "This check can't read it. Write it another way, teach additions-only.ts to read it, or say in the spec's ALLOWED what the frozen version does with it.";
const MAYBE = "With IF NOT EXISTS it may be there already, as something else: leave that out, and a name that's taken fails.";

/** Thrown at whatever isn't written the way this expects. */
class Unread extends Error {}
const unread = (): never => {
  throw new Unread();
};
function orUnread<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof Unread) return null;
    throw error;
  }
}

/** A column added since, to a table the frozen version has. It never writes one. */
interface Column {
  /** NOT NULL. */
  required: boolean;
  /** Has a default. Without one, it's null in the rows the frozen version writes. */
  filled: boolean;
  /** A unique or a foreign key holds only because it's null there. */
  mustStayNull: boolean;
}

/** What the migrations so far have made, which the frozen version doesn't know, and what may be done to the rest. */
class Additions {
  /** `table runs`, `index idx_runs`, `constraint runs.chk`, `trigger runs.name`, `function name`, `type name`. */
  private readonly made = new Set<string>();
  /** By `runs.name`. Tables made since aren't in it: all their columns are free. */
  private readonly columns = new Map<string, Column>();

  constructor(private readonly deletesFrom?: readonly string[]) {}

  /** Why a statement is more than an addition: nothing when it's one. */
  against(statement: Token[]): string[] {
    const sql = new Reader(statement);
    if (sql.takes('comment on')) return [];
    if (sql.takes('create')) return this.create(sql);
    if (sql.takes('alter table')) return this.alterTable(sql);
    if (sql.takes('alter index')) return this.alterOther('index', sql);
    if (sql.takes('alter type')) return this.alterOther('type', sql);
    if (sql.takes('drop')) return this.drop(sql);
    if (sql.takes('truncate')) return ['It empties a table.'];
    if (['select', 'with', 'insert', 'update', 'delete'].some((word) => is(statement[0], word))) return this.data(statement);
    return unread();
  }

  private isNew(table: string): boolean {
    return this.made.has(`table ${table}`);
  }

  private create(sql: Reader): string[] {
    const replaces = sql.takes('or replace');
    if (sql.takes('table')) return this.createTable(sql);
    if (sql.takes('unique index')) return this.createIndex(sql, true);
    if (sql.takes('index')) return this.createIndex(sql, false);
    if (sql.takes('extension')) return [];
    if (sql.takes('type')) return this.makes(`type ${sql.name()}`);
    if (sql.takes('function')) {
      const name = sql.name();
      return replaces && !this.made.has(`function ${name}`) ? ['It replaces a function the frozen version may run.'] : this.makes(`function ${name}`);
    }
    if (sql.takes('trigger') || sql.takes('constraint trigger')) {
      const name = sql.name();
      const table = sql.after('on').name();
      return this.isNew(table) ? this.makes(`trigger ${table}.${name}`) : [`Its trigger runs when the frozen version writes to ${table}.`];
    }
    if (sql.takes('rule')) {
      const table = sql.after('to').name();
      return this.isNew(table) ? [] : [`Its rule changes what the frozen version's statements on ${table} do.`];
    }
    return unread();
  }

  private makes(what: string): string[] {
    this.made.add(what);
    return [];
  }

  private createTable(sql: Reader): string[] {
    const reasons = sql.takes('if not exists') ? [MAYBE] : [];
    const table = sql.name();
    const body = sql.group();
    // More after the columns ties it to another table (INHERITS, PARTITION OF) or is rare here.
    if (!sql.done) unread();
    this.makes(`table ${table}`);
    return [...reasons, ...this.pointsAt(body)];
  }

  private createIndex(sql: Reader, isUnique: boolean): string[] {
    sql.takes('concurrently');
    const maybe = sql.takes('if not exists');
    const name = sql.name();
    if (!sql.takes('on')) unread();
    sql.takes('only');
    const table = sql.name();
    if (sql.takes('using')) sql.name();
    const keys = sql.group();
    if (!maybe) this.makes(`index ${beside(table, name)}`);
    if (this.isNew(table)) return [];
    if (isUnique) return this.unique(table, keys, sql.rest);
    return worksOut([...keys, ...sql.rest]) ? [] : ['What this index works out can fail on a row the frozen version writes, and then that write fails.'];
  }

  private alterTable(sql: Reader): string[] {
    sql.takes('if exists');
    sql.takes('only');
    const table = sql.name();
    return split(sql.rest, ',').flatMap((clause) => this.alter(table, new Reader(clause)));
  }

  private alter(table: string, sql: Reader): string[] {
    if (sql.takes('rename to')) return this.renames(`table ${table}`, `table ${beside(table, sql.name())}`);
    if (sql.takes('rename constraint')) return this.renamesIn(table, 'constraint', sql);
    if (sql.takes('rename')) return this.renamesIn(table, 'column', sql);
    if (sql.takes('add')) {
      if (CONSTRAINTS.some((word) => is(sql.rest[0], word))) return this.constraint(table, sql);
      sql.takes('column');
      return this.addColumn(table, sql);
    }
    if (sql.takes('drop')) {
      const kind = sql.takes('constraint') ? 'constraint' : 'column';
      sql.takes('column');
      sql.takes('if exists');
      const name = `${table}.${sql.name()}`;
      return this.isNew(table) || this.forgets(kind, name) ? [] : [`It drops the ${kind} ${name}, which the frozen version has.`];
    }
    if (sql.takes('alter')) {
      sql.takes('column');
      const name = `${table}.${sql.name()}`;
      if (this.isNew(table)) return [];
      const column = this.columns.get(name);
      return column ? this.alterAdded(name, column, sql) : [`It changes the column ${name}, which the frozen version reads and writes as it was.`];
    }
    return unread();
  }

  /** `ALTER COLUMN` of one added since: anything that leaves the frozen version's inserts working, which don't name it. */
  private alterAdded(name: string, column: Column, sql: Reader): string[] {
    const reasons: string[] = [];
    if (sql.takes('set default')) {
      column.filled = !is(sql.rest[0], 'null');
      reasons.push(...calls(sql.rest));
    } else if (sql.takes('drop default')) column.filled = false;
    else if (sql.takes('set not null')) column.required = true;
    else if (sql.takes('drop not null')) column.required = false;
    else if (!sql.takes('type') && !sql.takes('set data type')) unread();
    if (column.filled && column.mustStayNull) reasons.push(`${name} has a unique or a foreign key that holds because the frozen version leaves it null.`);
    return [...reasons, ...this.leftOut(name, column)];
  }

  private leftOut(name: string, column: Column): string[] {
    return column.required && !column.filled ? [`The frozen version's inserts leave ${name} out, so NOT NULL needs a default that stays.`] : [];
  }

  private addColumn(table: string, sql: Reader): string[] {
    const reasons = sql.takes('if not exists') ? [MAYBE] : [];
    const at = sql.rest.slice(0, 1);
    const name = `${table}.${sql.name()}`;
    if (this.isNew(table)) return this.pointsAt(sql.rest);
    const column: Column = { required: false, filled: false, mustStayNull: false };
    this.columns.set(name, column);
    const constraints: Token[][] = [];
    let named: Token[] = [];
    for (const part of definition(sql.rest).slice(1)) {
      const start = new Reader(part);
      if (start.takes('not null')) column.required = true;
      else if (start.takes('default')) {
        column.filled = !is(part[1], 'null');
        reasons.push(...calls(start.rest));
      } else if (start.takes('constraint')) named = part;
      else if (start.takes('generated')) reasons.push(`${name} is worked out for each row the frozen version writes, and that can fail.`);
      // A column's own constraint, as the table's: UNIQUE ("name"), FOREIGN KEY ("name") REFERENCES …
      else if (start.takes('unique')) constraints.push([...named.splice(0), part[0]!, OPEN, ...at, CLOSE]);
      else if (start.takes('references')) constraints.push([...named.splice(0), FOREIGN, KEY, OPEN, ...at, CLOSE, ...part]);
      else if (start.takes('check') || start.takes('primary key')) constraints.push([...named.splice(0), ...part]);
      else if (!start.takes('null') && !start.takes('collate')) unread();
    }
    return [...reasons, ...this.leftOut(name, column), ...constraints.flatMap((one) => this.constraint(table, new Reader(one)))];
  }

  /** `CONSTRAINT "x" CHECK (…)` and the other kinds, with a name or without. */
  private constraint(table: string, sql: Reader): string[] {
    if (sql.takes('constraint')) this.makes(`constraint ${table}.${sql.name()}`);
    if (this.isNew(table)) return this.pointsAt(sql.rest);
    if (sql.takes('check')) {
      const rule = sql.group();
      const old = this.old(table, rule);
      if (old) return [`The frozen version writes ${old} and doesn't know this check: it could write a row that fails it.`];
      return this.passes(table, rule) ? [] : ["The frozen version leaves the check's columns null, and this can't tell that it lets that through. Start it with \"column\" IS NULL OR."];
    }
    if (sql.takes('unique')) {
      const isNullOne = sql.takes('nulls not distinct');
      sql.takes('nulls distinct');
      return this.unique(table, sql.group(), isNullOne ? NULLS_NOT_DISTINCT : sql.rest);
    }
    if (sql.takes('exclude')) {
      if (sql.takes('using')) sql.name();
      return this.unique(table, sql.group(), sql.rest);
    }
    if (sql.takes('foreign key')) {
      const keys = sql.group();
      const old = this.old(table, keys);
      if (old) return [`The frozen version writes ${old} and doesn't know this foreign key: it could write a row that breaks it.`];
      const columns = this.named(table, keys);
      if (columns.some((column) => column.filled)) return ["The frozen version's rows get a default that has to be in the other table."];
      for (const column of columns) column.mustStayNull = true;
      return this.pointsAt(sql.rest);
    }
    if (sql.takes('not null')) {
      const name = `${table}.${sql.name()}`;
      const column = this.columns.get(name);
      if (!column) return [`The frozen version may write a null to ${name}.`];
      column.required = true;
      return this.leftOut(name, column);
    }
    return sql.takes('primary key') ? [`The frozen version writes no such key to ${table}.`] : unread();
  }

  /** A unique key on a table the frozen version writes to: its rows never collide when a part of the key is null in all of them. */
  private unique(table: string, keys: Token[], rest: Token[]): string[] {
    const old = this.old(table, [...keys, ...rest]);
    if (old) return [`The frozen version writes ${old} and doesn't know this has to be unique: it could write a row that collides.`];
    const nulls = split(keys, ',').filter((key) => staysNull(key) && this.named(table, key).some((column) => !column.filled));
    if (!nulls.length || says(rest, 'nulls not distinct')) return ["As far as this can tell, every row the frozen version writes has the same value here: they'd collide."];
    for (const column of nulls.flatMap((key) => this.named(table, key))) column.mustStayNull = true;
    return [];
  }

  /** Whether a check on columns added since lets a row through that the frozen version writes: null isn't false, and a default is the migration's own choice. */
  private passes(table: string, rule: Token[]): boolean {
    const columns = this.named(table, rule);
    if (columns.length && (columns.every((column) => column.filled) || staysNull(rule))) return true;
    return splitAt(rule, (token) => is(token, 'or')).some((part) => part.length === 3 && says(part, 'is null') && this.named(table, part).some((column) => !column.filled));
  }

  /** The first column an expression names that the frozen version may write, as `runs.name`. */
  private old(table: string, expression: Token[]): string | null {
    const name = names(expression).find((column) => !this.columns.has(`${table}.${column}`));
    return name === undefined ? null : `${table}.${name}`;
  }

  /** The columns added since that an expression names. */
  private named(table: string, expression: Token[]): Column[] {
    return names(expression).flatMap((column) => this.columns.get(`${table}.${column}`) ?? []);
  }

  /** What foreign keys in a definition do to the frozen version's deletes, which know nothing of the rows that point there. A cascade takes them to new tables too. */
  private pointsAt(list: Token[]): string[] {
    return splitAt(list, (token) => is(token, 'references')).slice(1).flatMap((after) => {
      const sql = new Reader(split(after, ',')[0] ?? []);
      const table = sql.name();
      if (says(sql.rest, 'on delete cascade') || says(sql.rest, 'on delete set null') || this.deletesFrom?.includes(table) === false) return [];
      return [`A delete by the frozen version that reaches ${table} fails while a row here points there: say ON DELETE CASCADE or ON DELETE SET NULL.`];
    });
  }

  private alterOther(kind: string, sql: Reader): string[] {
    sql.takes('if exists');
    const name = sql.name();
    if (sql.takes('rename to')) return this.renames(`${kind} ${name}`, `${kind} ${beside(name, sql.name())}`);
    return this.made.has(`${kind} ${name}`) ? [] : [`It changes the ${kind} ${name}, which the frozen version has.`];
  }

  private renames(from: string, to: string): string[] {
    return this.made.delete(from) ? this.makes(to) : [`It renames the ${from}, which the frozen version asks for by that name.`];
  }

  private renamesIn(table: string, kind: 'constraint' | 'column', sql: Reader): string[] {
    sql.takes('column');
    const from = `${table}.${sql.name()}`;
    const to = `${table}.${sql.after('to').name()}`;
    if (this.isNew(table)) return [];
    if (kind === 'constraint') return this.renames(`constraint ${from}`, `constraint ${to}`);
    const column = this.columns.get(from);
    if (!column) return [`It renames the column ${from}, which the frozen version asks for by that name.`];
    this.columns.set(to, column);
    return [];
  }

  private forgets(kind: string, name: string): boolean {
    return kind === 'column' ? this.columns.delete(name) : this.made.delete(`${kind} ${name}`);
  }

  private drop(sql: Reader): string[] {
    const kind = ['table', 'index', 'function', 'type', 'trigger'].find((word) => sql.takes(word));
    if (!kind) return ['It drops what the frozen version may use.'];
    sql.takes('concurrently');
    sql.takes('if exists');
    return split(sql.rest, ',').flatMap((one) => {
      const thing = new Reader(one);
      const own = thing.name();
      const name = kind === 'trigger' ? `${thing.after('on').name()}.${own}` : own;
      return this.forgets(kind, name) ? [] : [`It drops the ${kind} ${name}, which the frozen version has.`];
    });
  }

  /** Reads, and writes to tables made since. */
  private data(list: Token[]): string[] {
    const reasons: string[] = [];
    // The parentheses after an insert's table hold its columns.
    const columnsAt = new Set<number>();
    list.forEach((token, i) => {
      const before = list[i - 1];
      // SELECT … INTO makes a table.
      if (is(token, 'into') && !is(before, 'insert')) unread();
      const isLock = ['for', 'key', 'do'].some((word) => is(before, word));
      if (!is(token, 'insert') && !is(token, 'delete') && !(is(token, 'update') && !isLock)) return;
      const sql = new Reader(list, i + 1);
      if (!is(token, 'update') && !sql.takes(is(token, 'insert') ? 'into' : 'from')) unread();
      sql.takes('only');
      const table = sql.name();
      columnsAt.add(sql.at);
      if (!this.isNew(table)) reasons.push(`It ${CHANGES[token.text]} rows of ${table}, which the frozen version has.`);
    });
    return [...reasons, ...calls(list, columnsAt)];
  }
}

const CHANGES: Record<string, string> = { insert: 'adds', update: 'updates', delete: 'deletes' };
/** How a table's constraint starts, after ADD. A column can have one of these names only in quotes. */
const CONSTRAINTS = ['constraint', 'check', 'unique', 'primary', 'foreign', 'exclude', 'not'];
/** How a column's constraint starts, after its type. */
const COLUMN_CONSTRAINTS = new Set(['constraint', 'not', 'null', 'default', 'check', 'unique', 'primary', 'references', 'generated', 'collate']);
/** Words of an expression that aren't columns. */
const WORDS = new Set('all and any array as asc between case collate desc distinct else end false from ilike in include is like not null nulls or similar some then to true when where with'.split(' '));
/** Words that parentheses can follow without it being a call. */
const NOT_CALLS = new Set(
  'all and any array as between by cast conflict distinct else except exists filter from group having ilike in include intersect is join key lateral like materialized not on or order over returning row select set some then union using values when where with'.split(' '),
);
/** Calls that only work something out. */
const COMPUTES = new Set(
  'abs array_agg array_length btrim cardinality ceil char_length coalesce concat concat_ws count date_trunc encode extract floor gen_random_uuid greatest jsonb_agg jsonb_array_elements jsonb_array_elements_text jsonb_array_length jsonb_build_array jsonb_build_object jsonb_object_agg jsonb_set jsonb_typeof least left length lower max md5 min now nullif num_nonnulls num_nulls numeric regexp_replace replace right round row_number split_part string_agg substring sum to_jsonb trim unnest upper varchar'.split(' '),
);
/** Calls that are null when what they're given is. */
const NULL_FOR_NULL = new Set('abs array_length btrim cardinality char_length jsonb_array_length jsonb_typeof length lower md5 octet_length upper'.split(' '));
/** Calls that work out for every row, so that an index on them never fails a write. */
const NEVER_FAILS = new Set(['coalesce', 'lower', 'upper']);

/** The names an expression uses: quoted names, and bare words that aren't SQL's, a call or the type after `::`. */
function names(expression: Token[]): string[] {
  const isName = (token: Token, i: number) => token.kind === 'name' || (token.kind === 'word' && !WORDS.has(token.text) && !isCall(expression, i));
  return expression.filter((token, i) => isName(token, i) && !sign(expression[i - 1], ':')).map((token) => token.text);
}

function isCall(list: Token[], i: number): boolean {
  return sign(list[i + 1], '(') && list[i]!.kind === 'word' && !NOT_CALLS.has(list[i]!.text);
}

/** Calls whose effects can't be seen from here. Parentheses at `columnsAt` hold names, not what a call is given. */
function calls(list: Token[], columnsAt = new Set<number>()): string[] {
  return list.flatMap((token, i) => {
    if (!sign(list[i + 1], '(') || columnsAt.has(i + 1) || token.kind === 'sign' || token.kind === 'literal') return [];
    // AS k ("id"): a table's name and its columns'.
    if (is(list[i - 1], 'as') || NOT_CALLS.has(token.text) || COMPUTES.has(token.text)) return [];
    return [`It calls ${token.text}(), and this check doesn't know that it changes nothing. If it only works something out, add it to COMPUTES.`];
  });
}

/** Whether an expression is null when a column of it is. */
function staysNull(expression: Token[]): boolean {
  return expression.every((token, i) => !is(token, 'is') && !is(token, 'case') && (!isCall(expression, i) || NULL_FOR_NULL.has(token.text)));
}

/** Whether an index's expressions work out for any row: only calls, signs (->>, ||, =) and casts, a literal's, that can't fail. */
function worksOut(list: Token[]): boolean {
  return list.every((token, i) => {
    if (sign(token, ':')) return sign(list[i - 1], ':') || list[i - 1]?.kind === 'literal';
    if (token.kind === 'sign') return '()[],.-<>=!|'.includes(token.text);
    return !is(token, 'cast') && (!isCall(list, i) || NEVER_FAILS.has(token.text));
  });
}

/** A column's definition, cut where each of its constraints starts: its type, NOT NULL, DEFAULT 'a', REFERENCES "b" ON DELETE SET NULL. */
function definition(list: Token[]): Token[][] {
  // The second word of NOT NULL, SET NULL, SET DEFAULT and DEFAULT NULL starts nothing.
  return splitAt(list, (token, before) => token.kind === 'word' && COLUMN_CONSTRAINTS.has(token.text) && !['not', 'set', 'default'].some((word) => is(before, word)), true);
}

/** `idx` made on `storage.nodes` is `storage.idx`. */
function beside(table: string, name: string): string {
  return table.includes('.') ? `${table.slice(0, table.indexOf('.'))}.${name}` : name;
}

interface Token {
  kind: 'word' | 'name' | 'literal' | 'sign';
  /** A word in lower case, a name without its quotes, a literal as it's written, or one sign. */
  text: string;
  from: number;
  to: number;
}

const token = (kind: Token['kind'], text: string): Token => ({ kind, text, from: 0, to: 0 });
const OPEN = token('sign', '(');
const CLOSE = token('sign', ')');
const FOREIGN = token('word', 'foreign');
const KEY = token('word', 'key');
const NULLS_NOT_DISTINCT = ['nulls', 'not', 'distinct'].map((word) => token('word', word));

const is = (one: Token | undefined, word: string) => one?.kind === 'word' && one.text === word;
const sign = (one: Token | undefined, text: string) => one?.kind === 'sign' && one.text === text;
/** Whether these words come one after the other. */
const says = (list: Token[], words: string) => list.some((_, at) => new Reader(list, at).takes(words));

const SKIPPED = /\s+|--[^\n]*/y;
const LITERAL = /[eE]'(?:[^'\\]|''|\\[^])*'|'(?:[^']|'')*'|\$((?:[A-Za-z_]\w*)?)\$[^]*?\$\1\$|\$?\d[\w.]*/y;
const NAME = /"(?:[^"]|"")+"/y;
const WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
const SIGN = /[()[\],;.:+\-*/<>=~!@#%^&|?]/y;

/** SQL in pieces, without comments and spaces. What isn't one, such as a quote that never ends, can't be read. */
function tokens(sql: string): Token[] {
  const list: Token[] = [];
  let from = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = from;
    return pattern.exec(sql)?.[0];
  };
  while (from < sql.length) {
    const skipped = sql.startsWith('/*', from) ? comment(sql, from) : take(SKIPPED);
    if (skipped) {
      from += skipped.length;
      continue;
    }
    const literal = take(LITERAL);
    const name = literal ? undefined : take(NAME);
    const word = literal || name ? undefined : take(WORD);
    const written = literal ?? name ?? word ?? take(SIGN) ?? unread();
    const text = name ? name.slice(1, -1) : word ? word.toLowerCase() : written;
    list.push({ kind: literal ? 'literal' : name ? 'name' : word ? 'word' : 'sign', text, from, to: (from += written.length) });
  }
  return list;
}

/** A block comment, with the ones inside it. */
function comment(sql: string, from: number): string {
  const marks = /\/\*|\*\//g;
  marks.lastIndex = from;
  let depth = 0;
  do depth += (marks.exec(sql) ?? unread())[0] === '/*' ? 1 : -1;
  while (depth > 0);
  return sql.slice(from, marks.lastIndex);
}

/** Cuts a list at a sign that isn't inside parentheses. */
const split = (list: Token[], at: string) => splitAt(list, (token) => sign(token, at)).filter((part) => part.length > 0);

/** Cuts a list where `starts` says so, outside parentheses. The token it cuts at goes, or starts the next part with `keep`. */
function splitAt(list: Token[], starts: (token: Token, before?: Token) => boolean, keep = false): Token[][] {
  const parts: Token[][] = [[]];
  let depth = 0;
  list.forEach((token, i) => {
    if (sign(token, ')') || sign(token, ']')) depth--;
    const cut = depth === 0 && starts(token, list[i - 1]);
    if (cut) parts.push([]);
    if (!cut || keep) parts.at(-1)!.push(token);
    if (sign(token, '(') || sign(token, '[')) depth++;
  });
  return parts;
}

/** Reads a statement from left to right. */
class Reader {
  constructor(
    private readonly list: Token[],
    public at = 0,
  ) {}

  get rest(): Token[] {
    return this.list.slice(this.at);
  }

  get done(): boolean {
    return this.at >= this.list.length;
  }

  /** Moves past these words when they come next. */
  takes(words: string): boolean {
    const wanted = words.split(' ');
    if (!wanted.every((word, i) => is(this.list[this.at + i], word))) return false;
    this.at += wanted.length;
    return true;
  }

  /** Moves past the next one of this word. */
  after(word: string): this {
    while (!this.takes(word)) if (this.at++ >= this.list.length) unread();
    return this;
  }

  /** Moves past the name that has to come next: `runs` ("public" is where everything is), or `storage.nodes`. */
  name(): string {
    const parts: string[] = [];
    do {
      const next = this.list[this.at++];
      parts.push(next?.kind === 'word' || next?.kind === 'name' ? next.text : unread());
    } while (sign(this.list[this.at], '.') && this.at++);
    return (parts[0] === 'public' ? parts.slice(1) : parts).join('.');
  }

  /** Moves past the parentheses that have to come next, to what's inside. */
  group(): Token[] {
    if (!sign(this.list[this.at], '(')) unread();
    let depth = 0;
    for (let i = this.at; i < this.list.length; i++) {
      if (sign(this.list[i], '(')) depth++;
      if (!sign(this.list[i], ')') || --depth > 0) continue;
      const inside = this.list.slice(this.at + 1, i);
      this.at = i + 1;
      return inside;
    }
    return unread();
  }
}
