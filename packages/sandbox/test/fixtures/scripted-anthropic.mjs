// A scripted stand-in for the Anthropic Messages API, for the Claude Code end-to-end test. By
// default it runs inside the sandbox on 127.0.0.1:9997 (ANTHROPIC_BASE_URL), so no real model is
// called. Each turn it calls the next tool: Bash (writes hello.txt), then the MCP read_file tool,
// then it answers in text. It shares the MCP server on :9998 with scripted-model.mjs.
//
// The worker's tests run it behind the model proxy instead:
// - SCRIPTED_HOST, SCRIPTED_PORT: where it listens (default 127.0.0.1:9997).
// - SCRIPTED_WRITE: a workspace path. The MCP call is then write_file, saving a note there.
// - SCRIPTED_LOG: where it notes each request (default /tmp/scripted-anthropic.jsonl, in the
//   sandbox); empty for none.
import http from 'node:http';
import { appendFileSync } from 'node:fs';

const HOST = process.env.SCRIPTED_HOST ?? '127.0.0.1';
const PORT = Number(process.env.SCRIPTED_PORT ?? 9997);
const WRITE = process.env.SCRIPTED_WRITE;
const LOG = process.env.SCRIPTED_LOG ?? '/tmp/scripted-anthropic.jsonl';

const read = (req) =>
  new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);

http
  .createServer(async (req, res) => {
    const raw = await read(req);
    if (LOG) appendFileSync(LOG, `${JSON.stringify({ method: req.method, url: req.url })}\n`);
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    const body = JSON.parse(raw || '{}');
    const tools = (body.tools ?? []).map((tool) => tool.name);
    const results = (body.messages ?? []).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((block) => block.type === 'tool_result').length;
    const tool = WRITE ? 'mcp__otterflo__write_file' : 'mcp__otterflo__read_file';
    const plan = [];
    if (tools.includes('Bash')) plan.push({ name: 'Bash', input: { command: 'echo hello from the sandbox > hello.txt', description: 'Write hello.txt' } });
    // Claude Code lists MCP tools behind ToolSearch: load the tool's schema, then call it.
    if (tools.includes('ToolSearch')) plan.push({ name: 'ToolSearch', input: { query: `select:${tool}`, max_results: 1 } });
    plan.push(WRITE ? { name: tool, input: { path: WRITE, content: 'Notes from the sandbox.\n' } } : { name: tool, input: { path: '/Engineering/demo/notes.md' } });
    const next = tools.length > 0 ? plan[results] : undefined;
    const done = WRITE ? 'All done. I wrote hello.txt and saved the notes.' : 'All done. I wrote hello.txt and read the notes.';
    const text = next ? (results === 0 ? 'Let me look.' : 'Next step.') : tools.length > 0 ? done : 'Title';
    const usage = { input_tokens: 1000, output_tokens: 40, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 };
    const message = { id: `msg_${results}`, type: 'message', role: 'assistant', model: body.model ?? 'claude-opus-5-5', stop_sequence: null };

    if (!body.stream) {
      const content = [{ type: 'text', text }, ...(next ? [{ type: 'tool_use', id: `toolu_${results}`, name: next.name, input: next.input }] : [])];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content, stop_reason: next ? 'tool_use' : 'end_turn', usage }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send(res, 'message_start', { message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
    send(res, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send(res, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
    send(res, 'content_block_stop', { index: 0 });
    if (next) {
      send(res, 'content_block_start', { index: 1, content_block: { type: 'tool_use', id: `toolu_${results}`, name: next.name, input: {} } });
      send(res, 'content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(next.input) } });
      send(res, 'content_block_stop', { index: 1 });
    }
    send(res, 'message_delta', { delta: { stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } });
    send(res, 'message_stop', {});
    res.end();
  })
  .listen(PORT, HOST);
