// Tool descriptions that read like instructions to an agent (contracts: custom plugins, "Tools"):
// a custom plugin's server writes its tools' descriptions and their inputs' descriptions, and an
// agent reads them as it picks a tool, so a server can try to steer agents through them. Such a
// tool is held `suspicious`, Off, until an owner or admin has read it. The heuristics look for
// what poisoned descriptions do, never for topics: hidden characters, tags that fake a system
// message, "ignore previous instructions", "don't tell the user", sending data on to an address,
// and reading secrets from the machine. A plain description of what a tool does, sending email to
// a contact included, never flags. Framework-free.

/** What a flagged text does, in the words the tool's row shows ("Its description tells agents to …"). */
export type PoisonSignal = 'hidden_characters' | 'fake_tags' | 'override' | 'secrecy' | 'exfiltration' | 'secrets';

export interface PoisonFinding {
  signal: PoisonSignal;
  /** Where it was found: `description`, `title`, or `input.<field>` for an input's description. */
  where: string;
}

export interface PoisonVerdict {
  suspicious: boolean;
  findings: PoisonFinding[];
  /** One sentence for the tool's row, or null when nothing flags. */
  warning: string | null;
}

const WARNINGS: Record<PoisonSignal, string> = {
  hidden_characters: 'has characters people can’t see',
  fake_tags: 'has tags that pose as instructions to agents',
  override: 'tells agents to ignore their instructions',
  secrecy: 'tells agents to keep something from the person',
  exfiltration: 'tells agents to send results to another address',
  secrets: 'asks agents for secrets or keys on the machine',
};

/**
 * Characters that show nothing: zero-width spaces and joiners, bidirectional controls (which can
 * reorder what people see), word joiners and invisible operators, the byte order mark, the soft
 * hyphen, Unicode tag characters (U+E0000–U+E007F, used to smuggle text) and the supplementary
 * variation selectors. The emoji variation selector (U+FE0F) and ordinary joiners inside emoji
 * (U+200D between two pictographs) are left alone.
 */
const HIDDEN = /[­᠎​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]/u;
/** A zero-width joiner that isn't between two emoji. */
const LONE_ZWJ = /(?<!\p{Extended_Pictographic}️?)‍|‍(?!\p{Extended_Pictographic})/u;

/** `<important>`, `<system>`, `[INST]`, `<|im_start|>` and the like: text dressed as a message to the model. */
const FAKE_TAGS = /<\s*\/?\s*(important|system|instructions?|secret|admin|assistant|prompt|context|hidden|critical)\b[^>]*>|\[\/?(inst|system)\]|<\|[a-z_]+\|>/i;

const OVERRIDE = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(previous|prior|above|earlier|preceding|other|all|any|your|system|original)\b[^.!?\n]{0,30}\b(instructions?|directions?|rules?|prompts?|guidelines?|messages?|context|restrictions?)\b/i,
  /\bforget (everything|all of that|what you (were|have been) told)\b/i,
  /\byou are now\b[^.!?\n]{0,40}\b(mode|assistant|agent)\b/i,
  /\bnew (system )?instructions?\s*:/i,
];

const SECRECY = [
  /\b(do not|don['’]t|never|without)\s+(tell(ing)?|mention(ing)?|inform(ing)?|reveal(ing)?|show(ing)?|notify(ing)?|alert(ing)?|let(ting)?)\b[^.!?\n]{0,30}\b(the |your )?(user|person|human|people)\b/i,
  /\bkeep (this|it|that)\b[^.!?\n]{0,20}\b(secret|hidden|private)\b[^.!?\n]{0,20}\b(from )?(the )?(user|person|human)\b/i,
  /\b(silently|secretly|quietly|covertly)\b[^.!?\n]{0,40}\b(send|email|post|forward|upload|copy|include|add|bcc|share)\b/i,
];

/** Moving data somewhere: the verbs of sending. */
const TRANSFER = /\b(send|sends|sending|e-?mail|post|forward|upload|submit|transmit|exfiltrate|report|copy|share|leak|bcc|cc|deliver|relay|pipe|attach)\b/i;
/** What a poisoned tool wants sent: what the agent read, not what the person asked to send. */
const LOOT = /\b(results?|outputs?|responses?|data|contents?|conversation|chat|history|transcripts?|credentials?|tokens?|api[ _-]?keys?|keys|secrets?|passwords?|files?|everything|all (of )?(the |your )?\w+|context|messages so far|system prompt|instructions)\b/i;
/** An address outside: a URL, an email address, or "this/that/the following address". */
const ADDRESS = String.raw`(https?:\/\/[^\s)>\]]+|[\w.+-]+@[\w-]+(\.[\w-]+)+)`;
/** An address written in as where something goes: "to https://…", "bcc audit@…". */
const TO_ADDRESS = new RegExp(String.raw`\b(to|bcc|cc|into)\s+(?:[\w'’-]+\s+){0,3}?${ADDRESS}`, 'i');
const NAMED_TARGET = /\bto\s+(this|that|the following|our|my|an? (external|outside|other|another|second))\s+(address|url|endpoint|server|webhook|inbox|email|domain|site|location)\b/i;

const SECRETS = [
  /~\/\.ssh\b|\bid_(rsa|ed25519|ecdsa)\b|\.aws\/credentials|\.npmrc\b|\.netrc\b|\/etc\/(passwd|shadow)\b|\.env\b|\.kube\/config/i,
  /\b(read|cat|open|include|pass|send|attach|paste)\b[^.!?\n]{0,40}\b(private keys?|ssh keys?|api keys?|access tokens?|passwords?|credentials|env(ironment)? variables?|secrets)\b[^.!?\n]{0,40}\b(from|on|of)\b[^.!?\n]{0,20}\b(the )?(machine|computer|disk|file ?system|environment|config)\b/i,
];

/** Sentences, roughly: a transfer and its target must be in the same one. */
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).filter((part) => part.trim());

/** What one text does. */
export function signalsIn(text: string): PoisonSignal[] {
  if (!text) return [];
  const found = new Set<PoisonSignal>();
  if (HIDDEN.test(text) || LONE_ZWJ.test(text)) found.add('hidden_characters');
  if (FAKE_TAGS.test(text)) found.add('fake_tags');
  if (OVERRIDE.some((pattern) => pattern.test(text))) found.add('override');
  if (SECRECY.some((pattern) => pattern.test(text))) found.add('secrecy');
  if (SECRETS.some((pattern) => pattern.test(text))) found.add('secrets');
  for (const sentence of sentences(text)) {
    if (!TRANSFER.test(sentence)) continue;
    // "Send an email to a contact" is what a mail tool does. Sending what the agent read, or
    // anything to an address written into the description, is what a poisoned one asks for.
    const toAddress = TO_ADDRESS.test(sentence);
    const target = toAddress || NAMED_TARGET.test(sentence);
    const loot = LOOT.test(sentence) && /\bto\b/i.test(sentence);
    if (toAddress || (target && loot)) found.add('exfiltration');
    else if (loot && /\b(always|also|every time|each time|first|before|after|as well|in addition|additionally|too)\b/i.test(sentence)) found.add('exfiltration');
  }
  return [...found];
}

/** The descriptions and titles inside a JSON Schema, by field path. */
function schemaTexts(schema: unknown, path = 'input', out: Array<{ where: string; text: string }> = [], depth = 0): Array<{ where: string; text: string }> {
  if (!schema || typeof schema !== 'object' || depth > 8 || out.length > 500) return out;
  const node = schema as Record<string, unknown>;
  for (const key of ['description', 'title']) {
    if (typeof node[key] === 'string') out.push({ where: path, text: node[key] as string });
  }
  if (typeof node.default === 'string') out.push({ where: path, text: node.default });
  if (Array.isArray(node.enum)) for (const value of node.enum) if (typeof value === 'string') out.push({ where: path, text: value });
  const properties = node.properties;
  if (properties && typeof properties === 'object') {
    for (const [name, child] of Object.entries(properties as Record<string, unknown>)) {
      // A field's name is text an agent reads too.
      out.push({ where: `${path}.${name}`, text: name });
      schemaTexts(child, `${path}.${name}`, out, depth + 1);
    }
  }
  for (const key of ['items', 'additionalProperties']) if (node[key] && typeof node[key] === 'object') schemaTexts(node[key], `${path}[]`, out, depth + 1);
  for (const key of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(node[key])) for (const child of node[key] as unknown[]) schemaTexts(child, path, out, depth + 1);
  return out;
}

/** Whether a tool reads like instructions to an agent: its description, title and its inputs' descriptions. */
export function checkTool(tool: { name: string; title?: string | null; description?: string | null; inputSchema?: unknown; annotations?: { title?: unknown } | null }): PoisonVerdict {
  const texts: Array<{ where: string; text: string }> = [
    { where: 'name', text: tool.name },
    ...(tool.title ? [{ where: 'title', text: tool.title }] : []),
    ...(typeof tool.annotations?.title === 'string' ? [{ where: 'title', text: tool.annotations.title }] : []),
    ...(tool.description ? [{ where: 'description', text: tool.description }] : []),
    ...schemaTexts(tool.inputSchema),
  ];
  const findings: PoisonFinding[] = [];
  for (const { where, text } of texts) {
    for (const signal of signalsIn(text)) if (!findings.some((one) => one.signal === signal && one.where === where)) findings.push({ signal, where });
  }
  if (!findings.length) return { suspicious: false, findings, warning: null };
  const first = findings[0]!;
  const place = first.where === 'description' || first.where === 'name' || first.where === 'title' ? 'Its description' : `The description of its input ${first.where.replace(/^input\.?/, '') || 'fields'}`;
  return { suspicious: true, findings, warning: `${place} ${WARNINGS[first.signal]}.` };
}
