// What the model proxy lets through: the fields of a model call it knows, the agent's own tools,
// and the content an agent sends. Anything that would have the provider reach the internet for
// the sandbox (MCP servers on the provider's side, server tools, content fetched from a URL) is
// refused with a 400 that says why, and web search and fetch pass only when the run may use the
// web. Fields the proxy doesn't know are left out, so a call can't switch on something that
// costs more than the price table says. Kept in step with apps/runner/src/calls.rs.

/** The API of a call, by its route. */
export type Shape = 'messages' | 'chat' | 'responses';

/** What a call may do on the provider's side. */
export interface Allowance {
  /** The run's webfetch rule is Allowed, and the server lets sandboxes reach the internet. */
  web: boolean;
  /** The provider's web search has a price, so its cost can be counted. */
  pricedSearch: boolean;
}

/** A call's web searches and fetches may use this many each when the call names no limit. */
export const WEB_MAX_USES = 5;
/** A fetched page may add this many input tokens when the call names no limit. */
export const WEB_FETCH_MAX_CONTENT_TOKENS = 20_000;
/** The input tokens one web search's results are reserved for. */
export const WEB_SEARCH_RESULT_TOKENS = 10_000;

/** A call that may go out, as it goes out. */
export interface Checked {
  call: Record<string, unknown>;
  /** The most output tokens one choice may write. Null: it names no limit. */
  maxOutputTokens: number | null;
  /** The choices it asks for (Chat Completions' `n`): each may write that much. */
  choices: number;
  /** Input the provider may add on its side: search results and fetched pages. */
  webInputTokens: number;
  /** Web searches it may run. */
  webSearches: number;
  /**
   * What it continues on the provider's side, which the provider bills as input although the
   * call doesn't carry it: a stored response (`previous_response_id`) and stored items
   * (`item_reference`), by id.
   */
  references: { response: string | null; items: string[] };
}

/** A call the proxy refuses, with the reason the agent gets (400). */
export class CallRefused extends Error {}

const MESSAGES_FIELDS = new Set([
  'model', 'messages', 'system', 'max_tokens', 'metadata', 'stop_sequences', 'stream', 'temperature', 'top_k', 'top_p',
  'tools', 'tool_choice', 'thinking', 'service_tier', 'cache_control', 'context_management',
]);

const CHAT_FIELDS = new Set([
  'model', 'messages', 'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'n', 'stream', 'stream_options', 'stop',
  'presence_penalty', 'frequency_penalty', 'logit_bias', 'logprobs', 'top_logprobs', 'user', 'seed', 'tools', 'tool_choice',
  'parallel_tool_calls', 'functions', 'function_call', 'response_format', 'reasoning_effort', 'service_tier', 'metadata', 'store',
  'verbosity', 'prompt_cache_key', 'safety_identifier', 'prediction',
]);

const RESPONSES_FIELDS = new Set([
  'model', 'input', 'instructions', 'max_output_tokens', 'temperature', 'top_p', 'stream', 'stream_options', 'tools', 'tool_choice',
  'parallel_tool_calls', 'previous_response_id', 'reasoning', 'text', 'truncation', 'metadata', 'user', 'service_tier', 'include',
  'prompt_cache_key', 'safety_identifier', 'store', 'top_logprobs', 'max_tool_calls',
]);

/** Service tiers billed at the price table's rates. Others (priority) cost more and are left out. */
const TIERS = new Set(['auto', 'default', 'standard_only', 'flex']);

const MCP_REFUSED =
  "MCP servers on the model provider's side would reach the internet for the agent, so Otterflo refuses them. The run's own MCP servers are already set up for the agent.";
const CODE_REFUSED = "Code execution on the model provider's side is refused: the agent runs code in its own sandbox.";
const WEB_OFF = 'would reach the internet for the agent, and this run may not use the web (its webfetch rule), so Otterflo refuses it.';
const SEARCH_UNPRICED = "Web search on this provider's side has no price in Otterflo yet, so its cost can't be counted and Otterflo refuses it.";
const FILE_REFUSED = "Files kept on the model provider's side can't be used in a run: send the content itself.";

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const kind = (value: unknown): string | undefined => {
  const type = object(value)?.type;
  return typeof type === 'string' ? type : undefined;
};
const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null);
const refuse = (message: string): never => {
  throw new CallRefused(message);
};

/** Checks a model call's body and keeps only what may go out. Throws CallRefused. */
export function checkCall(shape: Shape, body: Record<string, unknown>, allowance: Allowance): Checked {
  const known = shape === 'messages' ? MESSAGES_FIELDS : shape === 'chat' ? CHAT_FIELDS : RESPONSES_FIELDS;
  const call: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (shape === 'messages' && key === 'mcp_servers') refuse(MCP_REFUSED);
    if (shape === 'messages' && key === 'container') refuse(CODE_REFUSED);
    if (shape === 'chat' && key === 'web_search_options') refuse(allowance.web ? SEARCH_UNPRICED : `Web search ${WEB_OFF}`);
    if (shape === 'responses' && key === 'background' && value !== false) {
      refuse("Background responses can't be counted while they run, so Otterflo refuses them.");
    }
    if (shape === 'responses' && key === 'prompt') refuse("Prompts stored on the model provider's side can bring their own tools, so Otterflo refuses them.");
    if (!known.has(key)) continue;
    if (key === 'service_tier' && !(typeof value === 'string' && TIERS.has(value))) continue;
    call[key] = value;
  }
  const checked: Checked = { call, maxOutputTokens: null, choices: 1, webInputTokens: 0, webSearches: 0, references: { response: null, items: [] } };
  if (shape === 'messages') checkMessages(checked, allowance);
  else if (shape === 'chat') checkChat(checked, allowance);
  else checkResponses(checked, allowance);
  return checked;
}

// --- Anthropic Messages ------------------------------------------------------------------------

function checkMessages(checked: Checked, allowance: Allowance): void {
  const { call } = checked;
  checked.maxOutputTokens = positive(call.max_tokens);
  if (call.tools !== undefined) {
    if (!Array.isArray(call.tools)) refuse('tools must be a list.');
    call.tools = (call.tools as unknown[]).map((tool) => anthropicTool(tool, checked, allowance));
  }
  if (call.system !== undefined && typeof call.system !== 'string') {
    if (!Array.isArray(call.system) || call.system.some((block) => kind(block) !== 'text')) refuse('The system prompt may hold text only.');
  }
  if (call.messages !== undefined) {
    if (!Array.isArray(call.messages)) refuse('messages must be a list.');
    for (const message of call.messages as unknown[]) {
      const content = object(message)?.content;
      if (Array.isArray(content)) for (const block of content) anthropicBlock(block, allowance);
      else if (content !== undefined && typeof content !== 'string') refuse("A message's content must be text or a list of blocks.");
    }
  }
}

/**
 * One tool of an Anthropic call: the agent's own (custom) tools pass; web search and fetch pass
 * when the run may use the web, with limits on how much they may do.
 */
function anthropicTool(tool: unknown, checked: Checked, allowance: Allowance): unknown {
  const value = object(tool);
  if (!value) return refuse('Each tool must be an object.');
  const type = kind(value);
  if (type === undefined || type === 'custom') return value;
  if (type.startsWith('web_search_')) {
    if (!allowance.web) refuse(`The model provider's web search ${WEB_OFF}`);
    if (!allowance.pricedSearch) refuse(SEARCH_UNPRICED);
    const uses = positive(value.max_uses) ?? WEB_MAX_USES;
    checked.webSearches += uses;
    checked.webInputTokens += uses * WEB_SEARCH_RESULT_TOKENS;
    return { ...value, max_uses: uses };
  }
  if (type.startsWith('web_fetch_')) {
    if (!allowance.web) refuse(`The model provider's web fetch ${WEB_OFF}`);
    const uses = positive(value.max_uses) ?? WEB_MAX_USES;
    const tokens = positive(value.max_content_tokens) ?? WEB_FETCH_MAX_CONTENT_TOKENS;
    checked.webInputTokens += uses * tokens;
    return { ...value, max_uses: uses, max_content_tokens: tokens };
  }
  if (type === 'mcp_toolset') return refuse(MCP_REFUSED);
  if (type.includes('code_execution')) return refuse(CODE_REFUSED);
  return refuse(`${type} tools are not let through: in a run, an agent uses its own tools only.`);
}

const ANTHROPIC_WEB_BLOCKS = new Set(['server_tool_use', 'web_search_tool_result', 'web_fetch_tool_result']);

/** One content block of an Anthropic message, and the blocks inside it. */
function anthropicBlock(block: unknown, allowance: Allowance): void {
  const type = kind(block);
  if (!type) return refuse('Each content block needs a type.');
  const value = object(block)!;
  if (['text', 'thinking', 'redacted_thinking', 'tool_use', 'search_result'].includes(type)) return;
  if (type === 'image' || type === 'document') return anthropicSource(value.source, allowance);
  if (type === 'tool_result') {
    if (Array.isArray(value.content)) for (const inner of value.content) anthropicBlock(inner, allowance);
    return;
  }
  if (ANTHROPIC_WEB_BLOCKS.has(type)) {
    if (!allowance.web) refuse(`A ${type} block comes from the provider's web tools, which ${WEB_OFF}`);
    return;
  }
  if (type.startsWith('mcp_')) return refuse(MCP_REFUSED);
  if (type.includes('code_execution') || type === 'container_upload') return refuse(CODE_REFUSED);
  refuse(`Otterflo doesn't let ${type} content through to the model provider.`);
}

function anthropicSource(source: unknown, allowance: Allowance): void {
  if (source === undefined) return;
  const type = kind(source);
  if (type === 'base64' || type === 'text') return;
  if (type === 'content') {
    const content = object(source)?.content;
    if (Array.isArray(content)) for (const inner of content) anthropicBlock(inner, allowance);
    return;
  }
  if (type === 'url') {
    if (!allowance.web) refuse(`Content the model provider fetches from a URL ${WEB_OFF}`);
    return;
  }
  if (type === 'file') return refuse(FILE_REFUSED);
  refuse(`Otterflo doesn't let ${type ?? 'unnamed'} sources through to the model provider.`);
}

// --- OpenAI Chat Completions -----------------------------------------------------------------

function checkChat(checked: Checked, allowance: Allowance): void {
  const { call } = checked;
  checked.choices = positive(call.n) ?? 1;
  checked.maxOutputTokens = positive(call.max_completion_tokens) ?? positive(call.max_tokens);
  if (call.tools !== undefined) {
    if (!Array.isArray(call.tools)) refuse('tools must be a list.');
    for (const tool of call.tools as unknown[]) {
      const type = kind(tool);
      if (type === 'function') continue;
      if (type === undefined) refuse('Each tool needs a type.');
      if (type!.startsWith('web_search')) refuse(`Web search ${WEB_OFF}`);
      if (type === 'mcp') refuse(MCP_REFUSED);
      refuse(`${type} tools are not let through: in a run, an agent uses its own function tools only.`);
    }
  }
  if (call.messages !== undefined) {
    if (!Array.isArray(call.messages)) refuse('messages must be a list.');
    for (const message of call.messages as unknown[]) {
      const content = object(message)?.content;
      if (Array.isArray(content)) for (const part of content) chatPart(part, allowance);
    }
  }
  // A prediction holds content parts too.
  const predicted = object(call.prediction)?.content;
  if (Array.isArray(predicted)) for (const part of predicted) chatPart(part, allowance);
}

function chatPart(part: unknown, allowance: Allowance): void {
  const type = kind(part);
  const value = object(part) ?? {};
  if (type === 'text' || type === 'refusal') return;
  // OpenAI sends { url }; Mistral also takes the URL as a plain string, and fetches it.
  if (type === 'image_url') {
    onlyKeys(value.image_url, ['url', 'detail'], 'image_url');
    return fetchedUrl(urlOf(value.image_url, 'image_url'), allowance);
  }
  if (type === 'input_audio') {
    const audio = value.input_audio;
    onlyKeys(audio, ['data', 'format'], 'input_audio');
    return inlineData(typeof audio === 'string' ? audio : object(audio)?.data, allowance);
  }
  if (type === 'file') {
    const file = object(value.file) ?? {};
    if (file.file_id !== undefined) refuse(FILE_REFUSED);
    onlyKeys(file, ['file_data', 'filename'], 'file');
    return inlineData(file.file_data, allowance);
  }
  if (type === undefined) refuse('Each content part needs a type.');
  refuse(`Otterflo doesn't let ${type} content through to the model provider.`);
}

/**
 * An object part holds only the keys the API defines: another key may be one an
 * OpenAI-compatible provider reads a URL from.
 */
function onlyKeys(value: unknown, keys: string[], field: string): void {
  const fields = object(value);
  if (!fields) return;
  const other = Object.keys(fields).find((key) => !keys.includes(key));
  if (other !== undefined) refuse(`${field} may hold ${keys.join(' and ')} only, not ${other}.`);
}

/** The URL in a field that holds one as a string or as `{ url }`. Any other shape is refused. */
function urlOf(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  const url = object(value)?.url;
  if (typeof url === 'string') return url;
  return refuse(`${field} must be a URL, or an object with a url.`);
}

/** A URL the provider would fetch: inline `data:` URLs pass; others only when the run may use the web. */
function fetchedUrl(url: string | undefined, allowance: Allowance): void {
  if (url === undefined || /^data:/i.test(url.trim()) || allowance.web) return;
  refuse(`Content the model provider fetches from a URL ${WEB_OFF}`);
}

/** Inline data (base64): a value that is a URL instead (it has a scheme, which base64 can't) is one the provider would fetch. */
function inlineData(data: unknown, allowance: Allowance): void {
  if (data === undefined || data === null) return;
  if (typeof data !== 'string') return refuse('Inline data must be text: base64, or a data: URL.');
  if (/^[a-z][a-z0-9+.-]*:/i.test(data.trim())) fetchedUrl(data, allowance);
}

// --- OpenAI Responses --------------------------------------------------------------------------

function checkResponses(checked: Checked, allowance: Allowance): void {
  const { call } = checked;
  checked.maxOutputTokens = positive(call.max_output_tokens);
  const previous = call.previous_response_id;
  if (previous !== undefined && previous !== null) {
    if (typeof previous !== 'string' || !previous) refuse('previous_response_id must be the id of a response.');
    checked.references.response = previous as string;
  }
  if (call.tools !== undefined) {
    if (!Array.isArray(call.tools)) refuse('tools must be a list.');
    for (const tool of call.tools as unknown[]) {
      const type = kind(tool);
      if (type === 'function' || type === 'custom') continue;
      if (type === undefined) refuse('Each tool needs a type.');
      if (type!.startsWith('web_search')) refuse(allowance.web ? SEARCH_UNPRICED : `The model provider's web search ${WEB_OFF}`);
      if (type === 'mcp') refuse(MCP_REFUSED);
      if (type === 'code_interpreter') refuse(CODE_REFUSED);
      refuse(`${type} tools are not let through: in a run, an agent uses its own function and custom tools only.`);
    }
  }
  if (Array.isArray(call.input)) for (const item of call.input) responsesItem(item, checked, allowance);
  else if (call.input !== undefined && typeof call.input !== 'string') refuse('input must be text or a list of items.');
}

const RESPONSES_ITEMS = new Set(['function_call', 'reasoning', 'custom_tool_call']);

function responsesItem(item: unknown, checked: Checked, allowance: Allowance): void {
  const value = object(item) ?? {};
  const type = kind(item) ?? (value.role !== undefined ? 'message' : '');
  // A tool's output may be a list of parts too: images and files among them.
  if (type === 'message' || type === 'function_call_output' || type === 'custom_tool_call_output') {
    const parts = type === 'message' ? value.content : value.output;
    if (Array.isArray(parts)) for (const part of parts) responsesPart(part, allowance);
    return;
  }
  if (type === 'item_reference') {
    if (typeof value.id !== 'string' || !value.id) refuse('An item_reference needs the id of an item.');
    checked.references.items.push(value.id as string);
    return;
  }
  if (RESPONSES_ITEMS.has(type)) return;
  if (type.startsWith('web_search')) refuse(`Web search ${WEB_OFF}`);
  if (type.startsWith('mcp_')) refuse(MCP_REFUSED);
  if (!type) refuse('Each input item needs a type.');
  refuse(`Otterflo doesn't let ${type} items through to the model provider.`);
}

function responsesPart(part: unknown, allowance: Allowance): void {
  const type = kind(part);
  const value = object(part) ?? {};
  if (type === 'input_text' || type === 'output_text' || type === 'refusal') return;
  if (type === 'input_audio') {
    const audio = value.input_audio;
    return inlineData(typeof audio === 'string' ? audio : object(audio)?.data, allowance);
  }
  if (type === 'input_image') {
    if (value.file_id !== undefined) refuse(FILE_REFUSED);
    return fetchedUrl(urlOf(value.image_url, 'image_url'), allowance);
  }
  if (type === 'input_file') {
    if (value.file_id !== undefined) refuse(FILE_REFUSED);
    fetchedUrl(urlOf(value.file_url, 'file_url'), allowance);
    return inlineData(value.file_data, allowance);
  }
  if (type === undefined) refuse('Each content part needs a type.');
  refuse(`Otterflo doesn't let ${type} content through to the model provider.`);
}

// --- Headers -----------------------------------------------------------------------------------

const BETAS = ['prompt-caching-', 'extended-cache-ttl-', 'context-1m-', 'context-management-'];
const WEB_BETAS = ['web-search-', 'web-fetch-'];

/**
 * The `anthropic-beta` values that may go out: prompt caching and the context window, and the
 * web tools when the run may use the web. Everything else is left out. Null: none are left.
 */
export function anthropicBetas(header: string, allowance: Allowance): string | null {
  const kept = header
    .split(',')
    .map((beta) => beta.trim())
    .filter((beta) => /^[A-Za-z0-9-]+$/.test(beta) && (BETAS.some((prefix) => beta.startsWith(prefix)) || (allowance.web && WEB_BETAS.some((prefix) => beta.startsWith(prefix)))));
  return kept.length ? kept.join(',') : null;
}

/** The agent's `anthropic-version`, when it looks like one (`2023-06-01`). */
export function anthropicVersion(header: string | undefined): string {
  return header && /^\d{4}-\d{2}-\d{2}$/.test(header) ? header : '2023-06-01';
}
