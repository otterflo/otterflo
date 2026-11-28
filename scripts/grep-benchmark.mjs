#!/usr/bin/env node
// grep_files at scale (contracts/search.md, "grep_files and the index"): makes a synthetic set of
// text files in a workspace of the dev stack through the normal APIs, waits for the search index
// to take them in, then times a set of patterns through MCP (`grep_files`, with the index) and
// straight from storage (`POST /v1/grep` without candidates: grep_files before the index).
//
//   node scripts/grep-benchmark.mjs --account account.json [--files 100000] [--runs 20] [--skip-create]
//
// The account file holds `{ "workspace": "<id>", "key": "ofk_…", "teams": [["Engineering", "<root id>"], …] }`
// (an owner's or admin's API key). Use `--account -` to read it from stdin. Run it where the API
// and storage answer: in the `app` container the defaults below do. It prints a JSON report.
// Every file is under `/<team>/<folder>` (default `/Engineering/grep-bench`): delete that folder
// to clean up. Sample text is invented; names use Acme and .example domains.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith('--')) pairs.push([arg.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
    return pairs;
  }, []),
);
const API = process.env.OTTERFLO_API_URL ?? 'http://localhost:4302';
const STORAGE = process.env.OTTERFLO_STORAGE_URL ?? 'http://storage:4303';
const FILES = Number(args.files ?? 100_000);
const PER_FOLDER = 1_000;
const RUNS = Number(args.runs ?? 20);
const SCAN_RUNS = Number(args['scan-runs'] ?? 5);
// A workspace's writes run one at a time, so a few at once keep it busy.
const CONCURRENCY = Number(args.concurrency ?? 8);
const TEAM = args.team ?? 'Engineering';
const FOLDER = args.folder ?? 'grep-bench';

const account = JSON.parse(args.account === '-' ? readFileSync(0, 'utf8') : readFileSync(args.account, 'utf8'));
const workspace = account.workspace;
const rootId = (account.teams ?? []).find(([name]) => name === TEAM)?.[1];
if (!workspace || !account.key || !rootId) throw new Error(`The account file needs workspace, key and the ${TEAM} team's root id`);
const log = (...parts) => console.error(new Date().toISOString().slice(11, 19), ...parts);

// --- HTTP -------------------------------------------------------------------------------------

/** fetch, waiting out an API that is restarting (the dev server restarts on every change). */
async function patientFetch(url, init) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (attempt >= 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

let token = null;
let tokenAt = 0;
async function storageToken() {
  if (!token || Date.now() - tokenAt > 4 * 60_000) {
    const res = await patientFetch(`${API}/v1/workspaces/${workspace}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${account.key}` } });
    if (!res.ok) throw new Error(`storage-token: ${res.status} ${await res.text()}`);
    token = (await res.json()).token;
    tokenAt = Date.now();
  }
  return token;
}

async function storage(method, path, body, type = 'application/json') {
  for (let attempt = 0; ; attempt++) {
    const res = await patientFetch(`${STORAGE}${path}`, {
      method,
      headers: { authorization: `Bearer ${await storageToken()}`, ...(body === undefined ? {} : { 'content-type': type }) },
      body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
    });
    const text = await res.text();
    // 503: the workspace was busy with other writes; try again shortly.
    if (res.status === 503 && attempt < 10) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      continue;
    }
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}

let rpc = 0;
async function grepFiles(input) {
  const res = await patientFetch(`${API}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${account.key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name: 'grep_files', arguments: input } }),
  });
  const body = await res.json();
  const text = body.result?.content?.[0]?.text;
  if (!res.ok || body.error || body.result?.isError) throw new Error(`grep_files ${JSON.stringify(input)}: ${res.status} ${text ?? JSON.stringify(body.error)}`);
  return JSON.parse(text);
}

async function folder(parentId, name, path) {
  const made = await storage('POST', '/v1/nodes', { parentId, name, kind: 'folder' });
  if (made.status === 201) return made.body.id;
  if (made.status !== 409) throw new Error(`folder ${path}: ${made.status} ${JSON.stringify(made.body)}`);
  const found = await storage('GET', `/v1/resolve?path=${encodeURIComponent(path)}`);
  return found.body.id;
}

// --- the synthetic files ----------------------------------------------------------------------

function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4_294_967_296;
  };
}
const SYLLABLES = ['ka', 'lo', 'mi', 'ne', 'ru', 'sa', 'ti', 'vo', 'ze', 'pa', 'qu', 'di', 'fo', 'gu', 'ha', 'jo', 'be', 'cy', 'wa', 'xe'];
const vocabulary = (() => {
  const random = rng(42);
  return Array.from({ length: 6_000 }, () => Array.from({ length: 2 + Math.floor(random() * 3) }, () => SYLLABLES[Math.floor(random() * SYLLABLES.length)]).join(''));
})();
const COMMON = ['the', 'and', 'import', 'function', 'return', 'const', 'value', 'report', 'customer', 'order', 'invoice', 'team', 'update'];

/** Lines that hold a needle in a share of files (`every` files have it), and how often each appears. */
const NEEDLES = [
  { name: 'unique', every: 33_333, line: (i) => `// see otterflo-needle-7f3a for ticket ${i}` },
  { name: 'parseConfig', every: 1_000, line: (i) => `  const settings = parseConfig(path${i % 7}, { strict: true });` },
  { name: 'loadSettings', every: 2_000, line: () => '  return loadSettings(defaults);' },
  { name: 'todo', every: 100, line: () => '// TODO(alex): split this into smaller steps' },
  { name: 'forecast', every: 200, line: (i) => (i % 2 ? 'The QuarterlyForecast for Acme is ready.' : 'see quarterlyforecast.example for the numbers') },
  { name: 'cafe', every: 500, line: () => 'Menu: café crème, two sugars' },
  { name: 'invoice', every: 10, line: (i) => `invoice_total = ${1000 + (i % 9000)}` },
];

function fileText(i) {
  const random = rng(i * 2_654_435_761 + 7);
  const target = 4_000 + Math.floor(random() * 24_000);
  const lines = [i % 3 === 0 ? `# Notes ${i}` : `import { thing${i % 97} } from './module${i % 89}';`];
  let size = lines[0].length;
  const needles = NEEDLES.filter((needle) => i % needle.every === 0);
  const at = new Set(needles.map(() => Math.floor(random() * 40)));
  for (let n = 0; size < target; n++) {
    let line;
    if (at.has(n) && needles.length) line = needles.shift().line(i);
    else {
      const words = [];
      for (let w = 0, count = 4 + Math.floor(random() * 12); w < count; w++) words.push(random() < 0.15 ? COMMON[Math.floor(random() * COMMON.length)] : vocabulary[Math.floor(random() * vocabulary.length)]);
      line = random() < 0.05 ? `${'  '.repeat(1 + Math.floor(random() * 3))}${words.join('_')}();` : words.join(' ');
    }
    lines.push(line);
    size += line.length + 1;
  }
  for (const needle of needles) lines.push(needle.line(i));
  return `${lines.join('\n')}\n`;
}

async function create() {
  const top = await folder(rootId, FOLDER, `/${TEAM}/${FOLDER}`);
  const folders = Math.ceil(FILES / PER_FOLDER);
  const ids = [];
  for (let f = 0; f < folders; f++) {
    const name = `d${String(f).padStart(3, '0')}`;
    ids.push(await folder(top, name, `/${TEAM}/${FOLDER}/${name}`));
  }
  const started = performance.now();
  let next = 0;
  let made = 0;
  let existed = 0;
  let bytes = 0;
  const worker = async () => {
    for (let i = next++; i < FILES; i = next++) {
      const text = fileText(i);
      const name = `f${String(i).padStart(6, '0')}.${i % 4 === 0 ? 'ts' : 'md'}`;
      const res = await storage('POST', `/v1/files?parentId=${ids[Math.floor(i / PER_FOLDER)]}&name=${name}`, Buffer.from(text), i % 4 === 0 ? 'text/plain' : 'text/markdown');
      if (res.status === 201) made++;
      else if (res.status === 409) existed++;
      else throw new Error(`upload ${name}: ${res.status} ${JSON.stringify(res.body)}`);
      bytes += Buffer.byteLength(text);
      if ((made + existed) % 5_000 === 0) log(`uploaded ${made + existed}/${FILES} (${(bytes / 1e9).toFixed(2)} GB)`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { files: FILES, made, existed, bytes, seconds: (performance.now() - started) / 1000 };
}

/** The index has caught up when a selective pattern reads a handful of files, not every changed one. */
async function waitForIndex() {
  const started = performance.now();
  for (;;) {
    const found = await grepFiles({ pattern: 'otterflo-needle-7f3a', maxMatches: 200 });
    const looked = found.filesSearched + found.filesSkipped;
    if (found.index === 'used' && looked < 50) return { seconds: (performance.now() - started) / 1000, filesLooked: looked };
    log(`waiting for the index: ${found.index}, ${looked} files read for one needle`);
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

// --- timing -----------------------------------------------------------------------------------

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const ms = (value) => Math.round(value * 10) / 10;

/** How many lines of the first `files` files hold a needle (the generator knows). */
function expected(names, files = FILES, from = 0) {
  let lines = 0;
  for (let i = from; i < files; i++) lines += NEEDLES.filter((needle) => names.includes(needle.name) && i % needle.every === 0).length;
  return lines;
}

async function timed(fn, runs) {
  const times = [];
  let last;
  for (let r = 0; r < runs; r++) {
    const start = performance.now();
    last = await fn();
    times.push(performance.now() - start);
  }
  return { last, p50: ms(percentile(times, 50)), p95: ms(percentile(times, 95)), min: ms(Math.min(...times)) };
}

async function run() {
  const base = `/${TEAM}/${FOLDER}`;
  const sub = `${base}/d042`;
  const subId = (await storage('GET', `/v1/resolve?path=${encodeURIComponent(sub)}`)).body.id;
  const cases = [
    { label: 'unique literal (4 files)', input: { pattern: 'otterflo-needle-7f3a' }, needles: ['unique'] },
    { label: 'identifier and paren (100 files)', input: { pattern: 'parseConfig\\(' }, needles: ['parseConfig'] },
    { label: 'alternation (150 files)', input: { pattern: '(parseConfig|loadSettings)\\(' }, needles: ['parseConfig', 'loadSettings'] },
    { label: 'case-insensitive (500 files)', input: { pattern: 'quarterlyforecast', ignoreCase: true }, needles: ['forecast'] },
    { label: 'Unicode phrase (200 files)', input: { pattern: 'café crème' }, needles: ['cafe'] },
    { label: 'literal in 1,000 files', input: { pattern: 'TODO\\(alex\\)' }, needles: ['todo'] },
    { label: 'literal in 1,000 files, one folder', input: { pattern: 'TODO\\(alex\\)', path: sub }, needles: ['todo'], from: 42_000, files: 43_000 },
    { label: 'literal in 10,000 files (too many)', input: { pattern: 'invoice_total = \\d+' }, needles: ['invoice'] },
    { label: 'no literal', input: { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, needles: [] },
  ];
  const results = [];
  for (const c of cases) {
    const input = { ...c.input, maxMatches: 200 };
    const indexed = await timed(() => grepFiles(input), RUNS);
    const under = c.input.path ? subId : undefined;
    const scan = await timed(
      async () => (await storage('POST', '/v1/grep', { ...(under ? { under } : {}), pattern: c.input.pattern, ignoreCase: c.input.ignoreCase ?? false, maxMatches: 200 })).body,
      SCAN_RUNS,
    );
    const want = c.needles.length ? expected(c.needles, c.files ?? FILES, c.from ?? 0) : null;
    const same = JSON.stringify(indexed.last.matches) === JSON.stringify(scan.last.matches.map(({ path, line, column, text }) => ({ path, line, column, text })));
    results.push({
      case: c.label,
      pattern: c.input.pattern,
      index: indexed.last.index,
      withIndex: { p50: indexed.p50, p95: indexed.p95, matches: indexed.last.matches.length, truncated: indexed.last.truncated, filesRead: indexed.last.filesSearched + indexed.last.filesSkipped },
      plainScan: { p50: scan.p50, p95: scan.p95, matches: scan.last.matches.length, truncated: scan.last.truncated, stoppedBy: scan.last.stoppedBy, filesRead: scan.last.filesSearched + scan.last.filesSkipped },
      expectedMatches: want === null ? null : Math.min(want, 200),
      expectedInAll: want,
      sameAsScan: same,
    });
    log(`${c.label}: index ${indexed.p50} ms p50, ${indexed.p95} ms p95 (${indexed.last.index}); scan ${scan.p50} ms (${scan.last.stoppedBy ?? 'complete'})`);
  }
  return results;
}

const report = { workspace, folder: `/${TEAM}/${FOLDER}`, files: FILES };
if (args['skip-create'] !== 'true') report.create = await create();
report.index = await waitForIndex();
report.queries = await run();
console.log(JSON.stringify(report, null, 2));
