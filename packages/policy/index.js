// What Otterflo keeps out of what agents send (README.md): secrets in tool inputs on approval
// cards and steps, and text shaped like an Anthropic credential. Plain JavaScript with types next
// to it (index.d.ts), so Node and TypeScript read it without a build step. Node only: it hashes
// and decodes with node:crypto and node:buffer.
export { base64Size, looseBase64Bytes } from './base64.js';
export {
  anthropicTokenFinding,
  bytesHoldAnthropicToken,
  holdsAnthropicToken,
  MAX_TOKEN_DEPTH,
  maskAnthropicTokens,
  maskAnthropicTokensIn,
  TOKEN_MASK,
  TOKEN_PREFIX,
  valueHoldsAnthropicToken,
} from './credentials.js';
export {
  binarySummary,
  COUNT_WORDS,
  FOLD_BUDGET,
  foldBudget,
  hidesValue,
  MAX_INPUT_BYTES,
  MAX_INPUT_DEPTH,
  MAX_INPUT_ITEMS,
  MAX_INPUT_KEYS,
  MAX_KEY_CHARS,
  namesSecret,
  ORDINARY_WORDS,
  PASS_WORDS,
  redactInput,
  REMOVED,
  SECRET_WORDS,
  secretKind,
  sizeWords,
  sniffMediaType,
  TOO_LARGE_NOTE,
} from './redaction.js';
export { clipText, compareCodePoints, safeText } from './text.js';
