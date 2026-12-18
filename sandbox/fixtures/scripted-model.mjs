// A scripted stand-in for a model and an MCP server, for the smoke test (scripts/smoke.sh): no
// real model is called. It needs only Node.
// - :9999 answers OpenAI-style streaming chat completions. Each turn it calls the next tool:
//   the shell, when the agent has one (writes hello.txt), then the MCP read_file tool, then it
//   answers in text. A search answer's call (no tools, its sources in the last message) gets the
//   first source's first sentence, cited.
// - :9998 is a minimal MCP server (Streamable HTTP, JSON answers) with read_file.
//
// The smoke test runs it in the `app` container, behind the runner's model proxy and with the
// real MCP server:
// - SCRIPTED_HOST, SCRIPTED_PORT: where the model listens (default 127.0.0.1:9999).
// - SCRIPTED_MCP_PORT: the MCP server's port (default 9998); 0 starts none.
// - SCRIPTED_WRITE: a workspace path. The second call is then the MCP write_file tool, saving a
//   note there, instead of read_file.
// - SCRIPTED_SWARM: a workspace folder, for agents a run starts. A run offered start_helpers (a
//   lead) starts one agent there, calls wait_for_helpers and ends its turn; woken with its
//   agent's news, it answers. A run without it (the agent) saves a note in the folder.
// - SCRIPTED_EDITS=1 (off by default): for trying what agents changed (contracts/git-changes.md)
//   by hand. With a shell (`bash` or `shell`) and a repo checkout in the system prompt ("- owner/name
//   at /path, on …"), every turn makes the next change in that checkout, picked from what the
//   checkout holds, so it works across chats, tasks and undone turns: adds a file, edits lines in a
//   source file, deletes a file, renames one, rewrites a generated file, then a large change
//   (a file too large to show, a lock file and a long new file). After those, each turn adds a line
//   to docs/CHANGELOG.md. The steps fit the preview's acme/website repo, and any repo gets at least
//   the changelog line. Each change is committed with its own message, as a coding agent would; a
//   change whose commit the branch has already (an undo after a push keeps it) isn't made again.
import http from 'node:http';

const HOST = process.env.SCRIPTED_HOST ?? '127.0.0.1';
const MODEL_PORT = Number(process.env.SCRIPTED_PORT ?? 9999);
const MCP_PORT = Number(process.env.SCRIPTED_MCP_PORT ?? 9998);
const WRITE = process.env.SCRIPTED_WRITE;
const SWARM = process.env.SCRIPTED_SWARM;
const EDITS = process.env.SCRIPTED_EDITS === '1';

/** Text of a message, plain or in parts. */
function textOf(message) {
  if (typeof message?.content === 'string') return message.content;
  return (Array.isArray(message?.content) ? message.content : []).map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n');
}

/** The first repo checkout the system prompt lists (apps/agent/src/prompt.ts, `repoLine`): its folder. */
function checkoutOf(messages) {
  for (const message of messages ?? []) {
    if (message.role !== 'system' && message.role !== 'developer') continue;
    const found = /^- [\w.-]+\/[\w.-]+ at (\/.+?), on /m.exec(textOf(message));
    if (found) return found[1];
  }
  return null;
}

/** Tool answers since the conversation's last user message: this turn's calls so far. */
function callsThisTurn(messages) {
  const list = messages ?? [];
  const lastUser = list.map((message) => message.role).lastIndexOf('user');
  return list.slice(lastUser + 1).filter((message) => message.role === 'tool').length;
}

/** SCRIPTED_EDITS' change for this turn, as one shell command run in the checkout. */
function editCommand(folder) {
  const quoted = `'${folder.replace(/'/g, `'\\''`)}'`;
  return `cd ${quoted} && ${EDIT_SCRIPT}`;
}

// Each branch checks what the checkout holds and makes the first change it lacks. Its last line,
// "Changed: …", is what the answer says.
const EDIT_SCRIPT = String.raw`set -e
# A step whose commit is in the branch already (an undo after a push keeps it) isn't made again.
made() { git log --format=%s -n 500 2>/dev/null | grep -Fxq "$1"; }
# Commits as the agent, as a coding agent would; the runner's end-of-turn commit takes anything left.
commit() { git add -A >/dev/null 2>&1 && git commit -q -m "$1" >/dev/null 2>&1 || true; }
if [ -d src/lib ] && [ ! -f src/lib/retry.js ] && ! made "Add a retry helper with backoff"; then
  mkdir -p test
  cat > src/lib/retry.js <<'EOF'
/**
 * Calls fn until it works, waiting longer after each failure: 200 ms, 400 ms, 800 ms.
 * Gives up after attempts tries and throws the last error.
 */
export async function withRetry(fn, { attempts = 4, baseMs = 200 } = {}) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      last = error;
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, baseMs * 2 ** attempt));
    }
  }
  throw last;
}

/** Whole seconds a client should wait before trying again, for a Retry-After header. */
export function retryAfterSeconds(resetAt, now = Date.now()) {
  return Math.max(1, Math.ceil((resetAt - now) / 1000));
}
EOF
  cat > test/retry.test.js <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryAfterSeconds, withRetry } from '../src/lib/retry.js';

test('retries until it works', async () => {
  let calls = 0;
  const answer = await withRetry(async () => {
    calls += 1;
    if (calls < 3) throw new Error('not yet');
    return 'ok';
  }, { baseMs: 1 });
  assert.equal(answer, 'ok');
  assert.equal(calls, 3);
});

test('waits at least a second', () => {
  assert.equal(retryAfterSeconds(1000, 999), 1);
  assert.equal(retryAfterSeconds(61_000, 1000), 60);
});
EOF
  commit "Add a retry helper with backoff"
  echo "Changed: Added src/lib/retry.js, a retry helper with backoff, and its test."
elif [ -f src/routes/pricing.js ] && ! grep -q retry-after src/routes/pricing.js && ! made "Answer 429 with Retry-After on the pricing API"; then
  cat > src/routes/pricing.js <<'EOF'
import { formatPrice } from '../lib/format.js';
import { retryAfterSeconds } from '../lib/retry.js';

const PLANS = [
  { id: 'free', name: 'Free', monthlyCents: 0, seats: 3 },
  { id: 'pro', name: 'Pro', monthlyCents: 1400, seats: 25 },
  { id: 'team', name: 'Team', monthlyCents: 3200, seats: 100 },
  { id: 'business', name: 'Business', monthlyCents: 4900, seats: 500 },
];

// At most LIMIT calls a minute from one address; past it, 429 with Retry-After.
const WINDOW_MS = 60_000;
const LIMIT = 120;
const windows = new Map();

export async function pricing(req, res) {
  const client = req.socket.remoteAddress ?? 'unknown';
  const now = Date.now();
  const seen = windows.get(client);
  const window = seen && now - seen.start < WINDOW_MS ? seen : { start: now, count: 0 };
  window.count += 1;
  windows.set(client, window);
  if (window.count > LIMIT) {
    res.writeHead(429, { 'retry-after': String(retryAfterSeconds(window.start + WINDOW_MS, now)) });
    return res.end();
  }
  const currency = new URL(req.url, 'http://x').searchParams.get('currency') ?? 'USD';
  const plans = PLANS.map((plan) => ({
    ...plan,
    price: formatPrice(plan.monthlyCents, currency),
  }));
  res.writeHead(200, {
    'content-type': 'application/json',
    'cache-control': 'public, max-age=300',
  });
  res.end(JSON.stringify({ plans }));
}
EOF
  commit "Answer 429 with Retry-After on the pricing API"
  echo "Changed: The pricing API (src/routes/pricing.js) now answers 429 with a Retry-After header past 120 calls a minute, lists the Business plan and caches for 5 minutes."
elif [ -f docs/launch-notes-2025.md ] && ! made "Remove the 2025 launch notes"; then
  rm docs/launch-notes-2025.md
  commit "Remove the 2025 launch notes"
  echo "Changed: Deleted docs/launch-notes-2025.md, which the 2026 site replaced."
elif [ -f src/lib/validate.js ] && ! made "Rename validate.js to validation.js"; then
  git mv src/lib/validate.js src/lib/validation.js
  sed -i 's/4,000 characters/4,000 characters or fewer/' src/lib/validation.js
  grep -rl "lib/validate.js" src | xargs -r sed -i 's#lib/validate.js#lib/validation.js#'
  commit "Rename validate.js to validation.js"
  echo "Changed: Renamed src/lib/validate.js to src/lib/validation.js and updated its import."
elif [ -f src/generated/routes.ts ] && ! grep -q /api/status src/generated/routes.ts && ! made "Add GET /api/status and regenerate the route table"; then
  cat > src/routes/status.js <<'EOF'
const started = Date.now();

export async function status(req, res) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: true, upSeconds: Math.round((Date.now() - started) / 1000) }));
}
EOF
  if [ -f src/server.js ]; then
    sed -i "s#^import { contact } from './routes/contact.js';#&\nimport { status } from './routes/status.js';#" src/server.js
    sed -i "s#^  'POST /api/contact': contact,#&\n  'GET /api/status': status,#" src/server.js
  fi
  cat > src/generated/routes.ts <<'EOF'
// Generated by "npm run routes" from src/server.js. Don't edit.
export const routes = [
  { method: 'GET', path: '/api/pricing', handler: 'pricing', file: 'src/routes/pricing.js' },
  { method: 'POST', path: '/api/contact', handler: 'contact', file: 'src/routes/contact.js' },
  { method: 'GET', path: '/api/status', handler: 'status', file: 'src/routes/status.js' },
] as const;

export type RouteName = (typeof routes)[number]['handler'];
export type RoutePath = (typeof routes)[number]['path'];
EOF
  commit "Add GET /api/status and regenerate the route table"
  echo "Changed: Added GET /api/status and generated the route table again (src/generated/routes.ts)."
elif [ -d src ] && [ ! -f data/store-locations.json ] && ! made "Add the store list, FAQ content and a lock file"; then
  mkdir -p data src/content
  {
    echo "["
    i=1
    while [ $i -le 1500 ]; do
      sep=","; [ $i -eq 1500 ] && sep=""
      printf '  {\n    "id": "store-%04d", "city": "Springfield %d", "region": "R%02d",\n    "open": "09:00", "close": "18:00"\n  }%s\n' $i $i $((i % 50)) "$sep"
      i=$((i + 1))
    done
    echo "]"
  } > data/store-locations.json
  {
    echo "// Questions people ask before they buy, for the FAQ page."
    echo "export const faq = ["
    i=1
    while [ $i -le 60 ]; do
      printf "  {\n    question: 'Question %d about plans, seats and billing?',\n    answer: 'Answer %d: every plan includes the core features; seats and support grow with the plan.',\n  },\n" $i $i
      i=$((i + 1))
    done
    echo "];"
  } > src/content/faq.js
  cat > package-lock.json <<'EOF'
{
  "name": "acme-website",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "acme-website",
      "engines": { "node": ">=22" }
    }
  }
}
EOF
  commit "Add the store list, FAQ content and a lock file"
  echo "Changed: Added the store list (data/store-locations.json, 6,000 lines), the FAQ content (src/content/faq.js) and a lock file."
else
  notes=docs/CHANGELOG.md
  [ -d docs ] || notes=NOTES.md
  n=$(git rev-list --count HEAD 2>/dev/null || echo 1)
  printf '\n- Change %s: small copy fixes on the pricing page.\n' "$n" >> "$notes"
  commit "Note the pricing copy fixes in the changelog"
  echo "Changed: Added a line to $notes."
fi`;

/** The text of the conversation's last message from the user: a run's prompt, or a wake's. */
function lastUserText(messages) {
  const last = [...(messages ?? [])].reverse().find((message) => message.role === 'user');
  if (!last) return '';
  if (typeof last.content === 'string') return last.content;
  return (Array.isArray(last.content) ? last.content : []).map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n');
}

/** SCRIPTED_SWARM's calls and last words for a run, from its tools and its last prompt. */
function swarmPlan(tools, messages) {
  const start = tools.find((name) => name.endsWith('start_helpers'));
  const wait = tools.find((name) => name.endsWith('wait_for_helpers'));
  const write = tools.find((name) => name.endsWith('write_file'));
  if (lastUserText(messages).includes('Your helpers have news.')) return { plan: [], text: `The agent I started saved its notes in ${SWARM}.` };
  if (start && wait) {
    const helpers = [{ title: 'Smoke notes', instructions: `Save a short note in ${SWARM}.`, scope: { write: [SWARM] } }];
    return { plan: [{ name: start, args: { helpers } }, { name: wait, args: {} }], text: 'I started an agent for the notes; Otterflo wakes me when it is done.' };
  }
  if (write) return { plan: [{ name: write, args: { path: `${SWARM}/notes.md`, content: 'Notes from the agent a run started.\n' } }], text: 'Saved the note.' };
  return { plan: [], text: 'Nothing to do.' };
}

const read = (req) =>
  new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });

function chunk(res, delta, finish = null, usage) {
  const body = { id: 'chatcmpl-test', object: 'chat.completion.chunk', created: 0, model: 'test-model', choices: delta === null ? [] : [{ index: 0, delta, finish_reason: finish }] };
  if (usage) body.usage = usage;
  res.write(`data: ${JSON.stringify(body)}\n\n`);
}

http
  .createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'test-model', object: 'model' }] }));
      return;
    }
    const body = JSON.parse((await read(req)) || '{}');
    const tools = (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name);
    const done = (body.messages ?? []).filter((message) => message.role === 'tool').length;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const usage = { prompt_tokens: 1200, completion_tokens: 40, total_tokens: 1240, prompt_tokens_details: { cached_tokens: 200 } };
    // A search answer (apps/api/src/search-answers): the first source's first sentence, cited.
    const last = (body.messages ?? []).at(-1)?.content;
    const source = typeof last === 'string' && last.startsWith('Sources:') ? /<source n="1"[^>]*>\n([\s\S]*?)\n<\/source>/.exec(last) : null;
    if (tools.length === 0 && source) {
      const sentence = (source[1].replace(/^…/, '').match(/[^.!?]+[.!?]?/) ?? [''])[0].trim();
      chunk(res, { role: 'assistant', content: `From what you can open: ${sentence.replace(/[.!?]$/, '')} ` });
      chunk(res, { content: '[1].' });
      chunk(res, {}, 'stop');
      chunk(res, null, null, { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930 });
      res.end('data: [DONE]\n\n');
      return;
    }
    if (tools.length === 0) {
      chunk(res, { role: 'assistant', content: 'Title' });
      chunk(res, {}, 'stop');
      chunk(res, null, null, { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 });
      res.end('data: [DONE]\n\n');
      return;
    }
    const shell = tools.find((name) => name === 'bash' || name === 'shell');
    const folder = EDITS && !SWARM && shell ? checkoutOf(body.messages) : null;
    if (folder) {
      // SCRIPTED_EDITS: one change in the checkout, then an answer that says what changed.
      const calls = callsThisTurn(body.messages);
      if (calls === 0) {
        chunk(res, { role: 'assistant', content: 'On it. ' });
        chunk(res, { tool_calls: [{ index: 0, id: `call_edit_${Date.now()}`, type: 'function', function: { name: shell, arguments: '' } }] });
        chunk(res, { tool_calls: [{ index: 0, function: { arguments: JSON.stringify({ command: editCommand(folder), description: 'Make the change' }) } }] });
        chunk(res, {}, 'tool_calls');
      } else {
        const output = textOf([...body.messages].reverse().find((message) => message.role === 'tool'));
        const changed = /Changed: (.+)/.exec(output);
        chunk(res, { role: 'assistant', content: changed ? `Done. ${changed[1]}` : `That didn't work: ${output.trim().slice(0, 300)}` });
        chunk(res, {}, 'stop');
      }
      chunk(res, null, null, usage);
      res.end('data: [DONE]\n\n');
      return;
    }
    const swarm = SWARM ? swarmPlan(tools, body.messages) : null;
    const plan = swarm ? swarm.plan : [];
    if (!swarm) {
      if (tools.includes('shell')) plan.push({ name: 'shell', args: { command: 'echo hello from the sandbox > hello.txt', description: 'Write hello.txt' } });
      if (WRITE) {
        const write = tools.find((name) => name.endsWith('write_file'));
        if (write) plan.push({ name: write, args: { path: WRITE, content: 'Notes from the sandbox.\n' } });
      } else {
        const mcp = tools.find((name) => name.endsWith('read_file'));
        if (mcp) plan.push({ name: mcp, args: { path: '/Engineering/demo/notes.md' } });
      }
    }
    const next = plan[done];
    if (next) {
      chunk(res, { role: 'assistant', content: done === 0 ? 'Let me look. ' : 'Now the notes. ' });
      chunk(res, { tool_calls: [{ index: 0, id: `call_${done}`, type: 'function', function: { name: next.name, arguments: '' } }] });
      chunk(res, { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(next.args) } }] });
      chunk(res, {}, 'tool_calls');
    } else {
      const text = swarm ? swarm.text : WRITE ? 'All done. I wrote hello.txt and saved the notes.' : 'All done. I wrote hello.txt and read the notes.';
      chunk(res, { role: 'assistant', content: text });
      chunk(res, {}, 'stop');
    }
    chunk(res, null, null, usage);
    res.end('data: [DONE]\n\n');
  })
  .listen(MODEL_PORT, HOST);

if (MCP_PORT > 0) {
  http
    .createServer(async (req, res) => {
      const raw = await read(req);
      if (req.method !== 'POST') return res.writeHead(405).end();
      const message = JSON.parse(raw);
      if (message.id === undefined) return res.writeHead(202).end();
      let result = {};
      if (message.method === 'initialize') {
        result = { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'otterflo', version: '0.0.1' } };
      } else if (message.method === 'tools/list') {
        result = { tools: [{ name: 'read_file', description: 'Read a workspace file', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }] };
      } else if (message.method === 'tools/call') {
        const authorized = req.headers.authorization === 'Bearer e2e-token';
        result = { content: [{ type: 'text', text: authorized ? 'Notes: ship on Friday.' : 'Unauthorized' }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    })
    .listen(MCP_PORT, HOST);
}
