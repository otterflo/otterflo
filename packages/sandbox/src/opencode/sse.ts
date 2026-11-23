/** One server-sent event. OpenCode sends only `data:` lines (JSON) and `: heartbeat` comments. */
export interface ServerSentEvent {
  event?: string;
  id?: string;
  data: string;
}

/** One event may be at most this many characters. A larger one ends the stream with an error. */
export const MAX_EVENT_CHARS = 16 * 1024 * 1024;

const BLOCK_END = /\r\n\r\n|\n\n|\r\r/;
/** A blank line is at most four characters, so three of them can be left over from the last chunk. */
const OVERLAP = 3;

/**
 * Parses a `text/event-stream` body into events. Each piece of text is searched once for the
 * blank line that ends an event (with the last few characters before it), so a long event
 * costs no more than its length.
 */
export async function* parseServerSentEvents(body: AsyncIterable<Uint8Array>, maxEventChars = MAX_EVENT_CHARS): AsyncGenerator<ServerSentEvent> {
  const decoder = new TextDecoder();
  // The event being read: its text so far, with no blank line in it.
  let parts: string[] = [];
  let size = 0;
  let tail = '';
  for await (const chunk of body) {
    let text = decoder.decode(chunk, { stream: true });
    while (text) {
      const window = tail + text;
      const match = BLOCK_END.exec(window);
      if (!match) {
        parts.push(text);
        size += text.length;
        tail = window.slice(-OVERLAP);
        if (size > maxEventChars) throw new Error(`The event stream sent an event longer than ${maxEventChars} characters.`);
        break;
      }
      // Where the blank line starts and ends in `text`. It may start in the tail, which is in `parts`.
      const start = match.index - tail.length;
      const end = match.index + match[0].length - tail.length;
      const before = parts.join('');
      const block = start >= 0 ? before + text.slice(0, start) : before.slice(0, before.length + start);
      text = text.slice(end);
      parts = [];
      size = 0;
      tail = '';
      const event = parseBlock(block);
      if (event) yield event;
    }
  }
  const last = parseBlock(parts.join('') + decoder.decode());
  if (last) yield last;
}

function parseBlock(block: string): ServerSentEvent | undefined {
  const data: string[] = [];
  let event: string | undefined;
  let id: string | undefined;
  for (const line of block.split(/\r\n|\r|\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
    else if (field === 'id') id = value;
  }
  if (data.length === 0) return undefined;
  return { data: data.join('\n'), ...(event ? { event } : {}), ...(id ? { id } : {}) };
}
