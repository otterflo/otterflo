// The shared cases (cases/*.json) with their generators expanded, for every implementation's
// tests: this package's (__tests__), the API's, and crates/otterflo-policy's, whose src/testing.rs
// expands them the same way. A generator is an object with one `$` key:
//
// - `{ "$repeat": [text, n] }`: text n times. `{ "$concat": [text, …] }`: texts joined.
// - `{ "$utf16": [unit, …] }`: a string from UTF-16 units. Rust reads it with
//   `String::from_utf16_lossy`: its strings can't hold a lone surrogate, so it gets the U+FFFD the
//   rule makes of one.
// - `{ "$base64": text or bytes }`: standard base64, padded. `{ "$bytes": [[hex, n], …] }`: each
//   hex run n times (inside `$base64`, or as a bytes case's `bytes`).
// - `{ "$range": n }`: [0, …, n - 1]. `{ "$fill": [n, value] }`: value n times.
// - `{ "$keys": [prefix, n, value] }`: an object with keys prefix0 … prefix(n - 1).
// - `{ "$entries": [[key, value], …] }`: an object whose keys may be generators.
// - `{ "$merge": [object, …] }`: the objects' keys together, in order.
// - `{ "$nest": [n, key, leaf] }`: leaf inside n objects under key. `{ "$nestList": [n, leaf] }`: inside n lists.
import { readFileSync } from 'node:fs';

/** A case file, `redaction` or `credentials`, as written (generators unexpanded). */
export function readCases(name) {
  return JSON.parse(readFileSync(new URL(`./cases/${name}.json`, import.meta.url), 'utf8'));
}

const text = (value) => {
  const expanded = expandCase(value);
  if (typeof expanded !== 'string') throw new Error(`Not text: ${JSON.stringify(value)}`);
  return expanded;
};

/** A bytes case's bytes: `{ "$bytes": [[hex, n], …] }`, or text as UTF-8. */
export function caseBytes(value) {
  const runs = value && typeof value === 'object' ? value.$bytes : undefined;
  if (!runs) return Buffer.from(text(value), 'utf8');
  return Buffer.concat(runs.map(([hex, count]) => Buffer.from(hex.repeat(count), 'hex')));
}

/** `value` with every generator expanded. */
export function expandCase(value) {
  if (Array.isArray(value)) return value.map(expandCase);
  if (value === null || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0].startsWith('$')) {
    const args = value[keys[0]];
    switch (keys[0]) {
      case '$repeat':
        return text(args[0]).repeat(args[1]);
      case '$concat':
        return args.map(text).join('');
      case '$utf16':
        return String.fromCharCode(...args);
      case '$base64':
        return caseBytes(args).toString('base64');
      case '$range':
        return Array.from({ length: args }, (_, i) => i);
      case '$fill':
        return Array.from({ length: args[0] }, () => expandCase(args[1]));
      case '$keys':
        return Object.fromEntries(Array.from({ length: args[1] }, (_, i) => [`${args[0]}${i}`, expandCase(args[2])]));
      case '$entries':
        return Object.fromEntries(args.map(([key, item]) => [text(key), expandCase(item)]));
      case '$merge':
        return Object.fromEntries(args.flatMap((part) => Object.entries(expandCase(part))));
      case '$nest': {
        let nested = expandCase(args[2]);
        for (let i = 0; i < args[0]; i++) nested = { [args[1]]: nested };
        return nested;
      }
      case '$nestList': {
        let nested = expandCase(args[1]);
        for (let i = 0; i < args[0]; i++) nested = [nested];
        return nested;
      }
      default:
        throw new Error(`Unknown generator ${keys[0]}`);
    }
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expandCase(item)]));
}
