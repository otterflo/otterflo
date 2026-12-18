// What a change looks like (contracts/git-changes.md, "Shapes"): plain JavaScript with types next
// to it (index.d.ts), so Node and the web app read it without a build step. The runner reads the
// same lists (generated-files.json) as it builds, and both sides' tests read cases/*.json.
import rules from './generated-files.json' with { type: 'json' };

/** The lists and caps, as generated-files.json has them. */
export const generatedFiles = rules;

const LOCK_FILES = new Set(rules.lockFiles);
const GENERATED = rules.generatedGlobs.map(globToRegExp);

/**
 * A glob as git's attributes read one, for a repo-relative path: `*` and `?` stay inside one
 * folder, `**​/` is any folders (none included), a trailing `/**` is everything inside.
 */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += c.replace(/[\\^$.|+()[\]{}]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

function baseName(path) {
  const at = path.lastIndexOf('/');
  return at < 0 ? path : path.slice(at + 1);
}

export function classify(path, stats) {
  if (LOCK_FILES.has(baseName(path))) return { generated: true, omitted: 'lock' };
  if (GENERATED.some((pattern) => pattern.test(path))) return { generated: true, omitted: 'generated' };
  const added = stats?.additions ?? 0;
  const chars = stats?.addedChars ?? 0;
  if (added > 0 && chars / added > rules.minifiedLineChars) return { generated: true, omitted: 'generated' };
  return { generated: false, omitted: null };
}

// ---------------------------------------------------------------------------------------------
// Git's patch text

const ZERO_SHA = /^0+$/;

/** A path as git writes it: plain, or in double quotes with C escapes (`\t`, `\"`, `\303\251`). */
export function unquotePath(text) {
  if (!text.startsWith('"') || !text.endsWith('"') || text.length < 2) return text;
  const bytes = [];
  const inner = text.slice(1, -1);
  const encoder = new TextEncoder();
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c !== '\\') {
      bytes.push(...encoder.encode(c));
      continue;
    }
    const next = inner[++i];
    if (next >= '0' && next <= '7') {
      let digits = next;
      while (digits.length < 3 && inner[i + 1] >= '0' && inner[i + 1] <= '7') digits += inner[++i];
      bytes.push(parseInt(digits, 8));
      continue;
    }
    const escapes = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
    bytes.push(escapes[next] ?? next.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** `a/x` → `x`; `/dev/null` → null. Quoted names first lose their quotes. */
function stripPrefix(raw) {
  const name = unquotePath(raw.trim());
  if (name === '/dev/null') return null;
  if (name.startsWith('a/') || name.startsWith('b/')) return name.slice(2);
  return name;
}

/** The two paths of a `diff --git a/x b/y` line, when the headers after it don't name them. */
function gitLinePaths(rest) {
  if (rest.startsWith('"')) {
    // "a/…" then a space and the second, quoted or not.
    const close = findQuoteEnd(rest, 0);
    const first = rest.slice(0, close + 1);
    return [stripPrefix(first), stripPrefix(rest.slice(close + 2))];
  }
  // Unquoted: `a/<p> b/<p>`. With the same path twice (no rename), split in the middle.
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === ' ' && rest.slice(2, half) === rest.slice(half + 3)) {
    return [rest.slice(2, half), rest.slice(half + 3)];
  }
  const at = rest.indexOf(' b/');
  if (at < 0) return [null, null];
  return [stripPrefix(rest.slice(0, at)), stripPrefix(rest.slice(at + 1))];
}

/**
 * The two names of `Binary files a/x and b/y differ`, either one `/dev/null`. Read by position, not
 * by a pattern, so a long line costs one pass.
 */
function binaryNames(line) {
  const ending = ' differ';
  if (!line.endsWith(ending)) return null;
  const rest = line.slice('Binary files '.length, -ending.length);
  let at = rest.indexOf(' and b/');
  if (at < 0) at = rest.indexOf(' and "b/');
  if (at < 0) at = rest.lastIndexOf(' and /dev/null');
  if (at < 0) return null;
  return [stripPrefix(rest.slice(0, at)), stripPrefix(rest.slice(at + ' and '.length))];
}

function findQuoteEnd(text, start) {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i;
  }
  return text.length - 1;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

function lineOf(raw) {
  return raw.endsWith('\r') ? raw.slice(0, -1) : raw;
}

/** Reads hunks from `lines` at `start`; returns the index after the last line it read. */
function readHunks(lines, start, hunks) {
  let i = start;
  while (i < lines.length) {
    const header = HUNK.exec(lines[i]);
    if (!header) break;
    const hunk = {
      oldStart: Number(header[1]),
      oldLines: header[2] === undefined ? 1 : Number(header[2]),
      newStart: Number(header[3]),
      newLines: header[4] === undefined ? 1 : Number(header[4]),
      section: header[5] ? header[5] : null,
      lines: [],
    };
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    let oldLeft = hunk.oldLines;
    let newLeft = hunk.newLines;
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith('\\')) {
        // "\ No newline at end of file": about the line before it.
        const last = hunk.lines[hunk.lines.length - 1];
        if (last) last.noNewline = true;
        i++;
        continue;
      }
      if (oldLeft <= 0 && newLeft <= 0) break;
      const mark = line[0];
      if (mark === '+') {
        hunk.lines.push({ kind: 'add', oldLine: null, newLine: newLine++, text: line.slice(1), noNewline: false });
        newLeft--;
      } else if (mark === '-') {
        hunk.lines.push({ kind: 'del', oldLine: oldLine++, newLine: null, text: line.slice(1), noNewline: false });
        oldLeft--;
      } else if (mark === ' ' || line === '') {
        // A context line; an empty one is a context line whose space a tool trimmed.
        hunk.lines.push({ kind: 'context', oldLine: oldLine++, newLine: newLine++, text: line.slice(1), noNewline: false });
        oldLeft--;
        newLeft--;
      } else {
        break;
      }
      i++;
    }
    hunks.push(hunk);
  }
  return i;
}

function count(hunks) {
  let additions = 0;
  let deletions = 0;
  let addedChars = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') {
        additions++;
        addedChars += line.text.length;
      } else if (line.kind === 'del') deletions++;
    }
  }
  return { additions, deletions, addedChars };
}

function finish(file) {
  const counted = count(file.hunks);
  file.additions = counted.additions;
  file.deletions = counted.deletions;
  const kind = classify(file.path, counted);
  file.generated = kind.generated;
  if (file.binary) file.omitted = 'binary';
  return file;
}

function emptyFile(path) {
  return {
    path,
    oldPath: null,
    status: 'modified',
    additions: 0,
    deletions: 0,
    binary: false,
    generated: false,
    omitted: null,
    oldSha: null,
    newSha: null,
    mode: null,
    hunks: [],
  };
}

function parseGitFile(lines, start) {
  const [fromLine, toLine] = gitLinePaths(lines[start].slice('diff --git '.length));
  let oldName = fromLine;
  let newName = toLine;
  let named = false;
  const file = emptyFile(newName ?? oldName ?? '');
  let oldMode = null;
  let newMode = null;
  let i = start + 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ') || HUNK.test(line)) break;
    if (line.startsWith('new file mode ')) {
      file.status = 'added';
      newMode = line.slice('new file mode '.length).trim();
    } else if (line.startsWith('deleted file mode ')) {
      file.status = 'deleted';
      oldMode = line.slice('deleted file mode '.length).trim();
    } else if (line.startsWith('old mode ')) {
      oldMode = line.slice('old mode '.length).trim();
    } else if (line.startsWith('new mode ')) {
      newMode = line.slice('new mode '.length).trim();
    } else if (line.startsWith('rename from ')) {
      file.status = 'renamed';
      oldName = unquotePath(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      file.status = 'renamed';
      newName = unquotePath(line.slice('rename to '.length));
      named = true;
    } else if (line.startsWith('copy from ')) {
      file.status = 'copied';
      oldName = unquotePath(line.slice('copy from '.length));
    } else if (line.startsWith('copy to ')) {
      file.status = 'copied';
      newName = unquotePath(line.slice('copy to '.length));
      named = true;
    } else if (line.startsWith('index ')) {
      const ids = /^index ([0-9a-f]+)\.\.([0-9a-f]+)(?: (\d+))?/.exec(line);
      if (ids) {
        file.oldSha = ZERO_SHA.test(ids[1]) ? null : ids[1];
        file.newSha = ZERO_SHA.test(ids[2]) ? null : ids[2];
        if (ids[3] && !oldMode && !newMode) {
          oldMode = ids[3];
          newMode = ids[3];
        }
      }
    } else if (line.startsWith('--- ')) {
      if (!named) oldName = stripPrefix(line.slice(4));
    } else if (line.startsWith('+++ ')) {
      const name = stripPrefix(line.slice(4));
      if (!named && name !== null) newName = name;
      if (!named && name === null) newName = null;
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.binary = true;
      if (line.startsWith('Binary files ')) {
        const both = binaryNames(line);
        if (both && !named) {
          const [a, b] = both;
          if (a !== null || b !== null) {
            oldName = a;
            newName = b;
          }
        }
      }
    }
  }
  if (file.status === 'deleted') {
    file.path = oldName ?? newName ?? '';
    file.oldPath = null;
  } else {
    file.path = newName ?? oldName ?? '';
    file.oldPath = file.status === 'renamed' || file.status === 'copied' ? oldName : null;
  }
  if (oldMode !== null || newMode !== null) {
    if (file.status === 'added') file.mode = { old: null, new: newMode };
    else if (file.status === 'deleted') file.mode = { old: oldMode, new: null };
    else if (oldMode !== newMode) file.mode = { old: oldMode, new: newMode };
  }
  // Skip a binary patch's lines up to the next file.
  i = readHunks(lines, i, file.hunks);
  while (i < lines.length && !lines[i].startsWith('diff --git ')) i++;
  return { file: finish(file), next: i };
}

export function parsePatch(text, file) {
  const lines = String(text ?? '')
    .split('\n')
    .map(lineOf);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const first = lines.findIndex((line) => line.startsWith('diff --git '));
  if (first < 0) {
    // GitHub's hunk-only patch for one file.
    if (!file) {
      if (lines.some((line) => HUNK.test(line))) throw new Error('@otterflo/diff: a patch without `diff --git` needs its file');
      return [];
    }
    const out = emptyFile(file.path);
    out.oldPath = file.oldPath ?? null;
    out.status = file.status ?? 'modified';
    const start = lines.findIndex((line) => HUNK.test(line));
    if (start >= 0) readHunks(lines, start, out.hunks);
    return [finish(out)];
  }
  const files = [];
  let i = first;
  while (i < lines.length) {
    if (!lines[i].startsWith('diff --git ')) {
      i++;
      continue;
    }
    const { file: parsed, next } = parseGitFile(lines, i);
    files.push(parsed);
    i = next;
  }
  return files;
}

// ---------------------------------------------------------------------------------------------
// Hidden lines

/** Git's and GitHub's context: a last hunk with fewer lines after its last change ends the file. */
const CONTEXT = 3;

export function gaps(file) {
  const hunks = file.hunks;
  if (!hunks.length || file.status === 'added' || file.status === 'deleted' || file.binary) return [];
  const out = [];
  // A hunk with no new lines (only deletions) names the line before it: `+4,0` sits after line 4.
  const startOf = (hunk) => (hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart);
  const endOf = (hunk) => (hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart + hunk.newLines);
  const first = hunks[0];
  if (startOf(first) > 1) out.push({ side: 'RIGHT', from: 1, to: startOf(first) - 1, afterHunk: null });
  for (let h = 0; h + 1 < hunks.length; h++) {
    const from = endOf(hunks[h]);
    const to = startOf(hunks[h + 1]) - 1;
    if (to >= from) out.push({ side: 'RIGHT', from, to, afterHunk: h });
  }
  const last = hunks[hunks.length - 1];
  const lastLine = last.lines[last.lines.length - 1];
  let trailing = 0;
  for (let l = last.lines.length - 1; l >= 0 && last.lines[l].kind === 'context'; l--) trailing++;
  const endsFile = trailing < CONTEXT || (lastLine && lastLine.noNewline && lastLine.kind !== 'del');
  if (!endsFile) out.push({ side: 'RIGHT', from: endOf(last), to: Infinity, afterHunk: hunks.length - 1 });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Small helpers both sides use

/** A file without its hunks. */
export function summarize(file) {
  return {
    path: file.path,
    oldPath: file.oldPath,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    binary: file.binary,
    generated: file.generated,
  };
}

/** Files, additions and deletions of a list, with the files left out of it (`moreFiles`). */
export function statsOf(files, more) {
  const stats = { files: files.length, additions: 0, deletions: 0 };
  for (const file of files) {
    stats.additions += file.additions;
    stats.deletions += file.deletions;
  }
  if (more) {
    stats.files += more.count;
    stats.additions += more.additions;
    stats.deletions += more.deletions;
  }
  return stats;
}
