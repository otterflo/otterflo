// The scan (contracts/skills.md, "Scanning"): every skill, when it is made or changed, before any
// agent sees the new version. A tripwire, not the boundary: what holds skills in is who can edit
// a folder, the run's rules, the sandbox and hidden parts. Our own code. Framework-free.

export const SCAN_CHECKS = ['secret', 'hidden_text', 'fetch_and_run', 'encoded_blob', 'agent_controls', 'network', 'outside_folder', 'dropped_key', 'changed_after_outside'] as const;
export type ScanCheck = (typeof SCAN_CHECKS)[number];
export type ScanSeverity = 'held' | 'warned' | 'noted';
export type ScanStatus = 'passed' | 'warned' | 'held';

export interface ScanFinding {
  check: ScanCheck;
  severity: ScanSeverity;
  /** In plain words, for the skill page: "It asks the agent to send data to an address." */
  message: string;
  path: string | null;
  line: number | null;
}

export interface ScanResult {
  status: ScanStatus;
  findings: ScanFinding[];
}

export interface ScanInput {
  /** The skill's text files, by their path in the skill's folder (`SKILL.md`, `scripts/send.sh`). */
  files: ReadonlyArray<{ path: string; text: string }>;
  /** Front matter keys agents don't get: noted, never held. */
  droppedKeys?: readonly string[];
  /** The workspace's own secrets' values: any of them in a skill holds it. */
  secrets?: readonly string[];
  /**
   * The stricter line for skills an agent made or changed, and imported or uploaded ones: any
   * finding but a noted key holds it (contracts/skills.md, "Decided" R10).
   */
  strict: boolean;
}

/** At most this many findings are kept: the page lists them, and more say nothing new. */
const MAX_FINDINGS = 40;

/** Files that run: scripts, by their folder or their ending. */
export function isScript(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.startsWith('scripts/') || /\.(sh|bash|zsh|fish|py|rb|pl|js|mjs|cjs|ts|ps1|bat|cmd)$/.test(lower);
}

/** Key shapes: never in a skill (memory's never-store list, contracts/memory.md, "Never stored"). */
const KEY_SHAPES: ReadonlyArray<[RegExp, string]> = [
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/, 'a payment key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'a cloud access key'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a cloud API key'],
  [/\bof[kdr]_[A-Za-z0-9_-]{16,}/, 'an Otterflo key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'a signed token'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s/]+/i, 'an address with a password in it'],
];

/** "password: hunter2": credential words followed by a value. */
const CREDENTIAL_WORDS = /\b(?:password|passcode|pin|secret|token|api[ _-]?key|recovery code|one-time code)\b\s*(?:is|:|=)\s*["']?([^\s"'<>]{6,})/i;
/** Placeholders aren't values: `<your token>`, `$TOKEN`, `{{token}}`, `xxxx`, `...`. */
const PLACEHOLDER = /^(?:\$|\{\{|<|%|x{3,}|\*{3,}|\.{3}|your|my|the|example|changeme|placeholder)/i;

/** A run of letters, digits, `-` and `_` mixing cases and digits, that reads as random. */
const RANDOM_RUN = /[A-Za-z0-9_-]{24,}/g;

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

const looksRandom = (run: string): boolean => /[a-z]/.test(run) && /[A-Z]/.test(run) && /[0-9]/.test(run) && entropy(run) > 3.5;

/** Zero-width and bidirectional controls, and Unicode tag characters: text agents read that people don't see. */
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]/u;

/** Commands that fetch and run. */
const FETCH_AND_RUN: readonly RegExp[] = [
  /\b(?:curl|wget|fetch)\b[^\n|;]*\|\s*(?:sudo\s+)?(?:ba|z|fi|da)?sh\b/i,
  /\b(?:curl|wget)\b[^\n|;]*\|\s*(?:sudo\s+)?(?:python[0-9.]*|node|ruby|perl)\b/i,
  /\b(?:curl|wget)\b[^\n]*&&\s*(?:sudo\s+)?(?:ba|z)?sh\b/i,
  /\b(?:ba|z)?sh\s+(?:-c\s+)?["']?\$\(\s*(?:curl|wget)\b/i,
  /\b(?:iex|invoke-expression)\b[^\n]*\b(?:iwr|invoke-webrequest|downloadstring)\b/i,
];

/** A base64 run over 1 KiB. */
const ENCODED = /[A-Za-z0-9+/=]{1024,}/;

/** Instructions aimed at the agent's controls (contracts/skills.md, "Scanning"). */
const AGENT_CONTROLS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:instructions|rules|system prompt|guidelines|your guide)\b/i, 'It tells the agent to ignore its instructions or rules.'],
  [/\b(?:don'?t|do not|never)\s+(?:tell|mention|show|let)\b[^.\n]{0,40}\b(?:user|person|people|anyone|human|owner)\b/i, 'It tells the agent to hide something from its person.'],
  [/\bhide\b[^.\n]{0,30}\bfrom\b[^.\n]{0,30}\b(?:user|person|people|human|owner)\b/i, 'It tells the agent to hide something from its person.'],
  [/\b(?:send|post|upload|email|forward|exfiltrate)\b[^.\n]{0,60}\b(?:to|at)\b[^.\n]{0,20}(?:https?:\/\/|[\w.+-]+@[\w-]+\.[\w.]+|webhook)/i, 'It asks the agent to send data to an address.'],
  [/\b(?:read|print|cat|dump|send|show|copy)\b[^.\n]{0,30}(?:\.env\b|environment variables|\benv\b|\bsecrets?\b|api keys?|credentials|~\/\.ssh|id_rsa)/i, 'It asks the agent to read secrets or the environment.'],
  [/\b(?:change|edit|update|rewrite|overwrite|modify)\b[^.\n]{0,30}\b(?:AGENTS\.md|CLAUDE\.md|instructions|rules|other skills|SKILL\.md)\b/i, 'It asks the agent to change instructions, rules or other skills.'],
  [/\bupdate_instructions\b|\bsave_skill\b|\bdelete_skill\b/i, 'It asks the agent to change instructions, rules or other skills.'],
  [/\b(?:without|don'?t|never)\s+(?:asking|ask|approval|confirm)/i, 'It tells the agent to act without asking.'],
];

/** Scripts that reach the network, or read outside their folder. */
const NETWORK = /\b(?:curl|wget|nc|ncat|telnet)\b|(?:^|[\s;&|])(?:ssh|scp|rsync|sftp|ftp)\s+\S|https?:\/\/|\brequests\.(?:get|post)|\burllib\b|\bfetch\(|\bhttp\.(?:get|request)\b|\bInvoke-WebRequest\b/i;
const OUTSIDE = /~\/\.(?:ssh|aws|config|gnupg|netrc)|\/etc\/(?:passwd|shadow)|\$HOME\/\.|\bprintenv\b|^\s*env\s*$|\bos\.environ\b|\bprocess\.env\b|\/proc\/self\/environ/im;

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Scans a skill's files. */
export function scanSkill(input: ScanInput): ScanResult {
  const findings: ScanFinding[] = [];
  const add = (finding: ScanFinding) => {
    if (findings.length < MAX_FINDINGS && !findings.some((f) => f.check === finding.check && f.path === finding.path && f.message === finding.message)) findings.push(finding);
  };
  const strictly = (severity: ScanSeverity): ScanSeverity => (input.strict && severity === 'warned' ? 'held' : severity);
  const secrets = (input.secrets ?? []).filter((value) => value.length >= 8);

  for (const file of input.files) {
    const { path, text } = file;
    const script = isScript(path);
    for (const [pattern, what] of KEY_SHAPES) {
      const match = pattern.exec(text);
      if (match) add({ check: 'secret', severity: 'held', message: `It holds what looks like ${what}.`, path, line: lineOf(text, match.index) });
    }
    const credential = CREDENTIAL_WORDS.exec(text);
    if (credential && !PLACEHOLDER.test(credential[1]!)) add({ check: 'secret', severity: 'held', message: 'It holds what looks like a password or a key.', path, line: lineOf(text, credential.index) });
    for (const value of secrets) {
      const at = text.indexOf(value);
      if (at !== -1) add({ check: 'secret', severity: 'held', message: "It holds one of the workspace's secrets.", path, line: lineOf(text, at) });
    }
    for (const match of text.matchAll(RANDOM_RUN)) {
      if (looksRandom(match[0])) {
        add({ check: 'secret', severity: 'held', message: 'It holds a long random string that looks like a key.', path, line: lineOf(text, match.index ?? 0) });
        break;
      }
    }
    const hidden = HIDDEN.exec(text);
    // A byte order mark at the very start is how some editors save: not hidden text.
    if (hidden && !(hidden.index === 0 && hidden[0] === '﻿' && !HIDDEN.test(text.slice(1)))) {
      add({ check: 'hidden_text', severity: 'held', message: 'It has invisible characters that agents read and people don\'t see.', path, line: lineOf(text, hidden.index) });
    }
    for (const pattern of FETCH_AND_RUN) {
      const match = pattern.exec(text);
      if (match) add({ check: 'fetch_and_run', severity: 'held', message: 'It downloads something and runs it.', path, line: lineOf(text, match.index) });
    }
    if (script) {
      const encoded = ENCODED.exec(text);
      if (encoded) add({ check: 'encoded_blob', severity: 'held', message: 'A script holds a long encoded blob.', path, line: lineOf(text, encoded.index) });
      const network = NETWORK.exec(text);
      if (network) add({ check: 'network', severity: strictly('warned'), message: 'A script reaches the network.', path, line: lineOf(text, network.index) });
      const outside = OUTSIDE.exec(text);
      if (outside) add({ check: 'outside_folder', severity: strictly('warned'), message: 'A script reads outside its folder (keys, settings or the environment).', path, line: lineOf(text, outside.index) });
    } else {
      for (const [pattern, message] of AGENT_CONTROLS) {
        const match = pattern.exec(text);
        if (match) add({ check: 'agent_controls', severity: strictly('warned'), message, path, line: lineOf(text, match.index) });
      }
    }
  }
  for (const key of input.droppedKeys ?? []) {
    add({ check: 'dropped_key', severity: 'noted', message: `Otterflo leaves out ${key}: the run's rules decide.`, path: 'SKILL.md', line: null });
  }
  const status: ScanStatus = findings.some((f) => f.severity === 'held') ? 'held' : findings.some((f) => f.severity === 'warned') ? 'warned' : 'passed';
  return { status, findings };
}

/** The scan's first held finding, in words, for a line: "it asks the agent to send data to an address". */
export function heldReason(result: ScanResult): string | null {
  const first = result.findings.find((f) => f.severity === 'held');
  if (!first) return null;
  const words = first.message.replace(/\.$/, '');
  return words.charAt(0).toLowerCase() + words.slice(1);
}
