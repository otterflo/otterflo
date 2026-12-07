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
import http from 'node:http';

const HOST = process.env.SCRIPTED_HOST ?? '127.0.0.1';
const MODEL_PORT = Number(process.env.SCRIPTED_PORT ?? 9999);
const MCP_PORT = Number(process.env.SCRIPTED_MCP_PORT ?? 9998);
const WRITE = process.env.SCRIPTED_WRITE;
const SWARM = process.env.SCRIPTED_SWARM;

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
