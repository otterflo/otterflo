/**
 * A server-sent events parser (the WHATWG `text/event-stream` format), fed text as it arrives.
 * The run stream reads events with `fetch`, so it can send `?since=`, see status codes and
 * reconnect on its own terms; EventSource can do none of that.
 */

export interface SseMessage {
  /** The `event:` field; `message` when there was none. */
  event: string;
  /** The `data:` lines, joined with newlines. */
  data: string;
  /** The `id:` field, when the event had one. */
  id: string | null;
}

export class SseParser {
  #buffer = "";
  #event = "";
  #data: string[] = [];
  #id: string | null = null;
  #hasData = false;
  /** A chunk ended on "\r": a "\n" at the start of the next one belongs to the same line break. */
  #skipLineFeed = false;

  /** The last `id:` seen, as EventSource keeps it for `Last-Event-ID`. */
  lastEventId: string | null = null;

  /** Parses a chunk of text and returns the events it completed. */
  push(chunk: string): SseMessage[] {
    let text = chunk;
    if (this.#skipLineFeed && text.startsWith("\n")) text = text.slice(1);
    this.#skipLineFeed = false;
    this.#buffer += text;

    const messages: SseMessage[] = [];
    let start = 0;
    for (let index = 0; index < this.#buffer.length; index++) {
      const char = this.#buffer[index];
      if (char !== "\n" && char !== "\r") continue;
      const line = this.#buffer.slice(start, index);
      if (char === "\r") {
        if (index + 1 < this.#buffer.length) {
          if (this.#buffer[index + 1] === "\n") index++;
        } else {
          this.#skipLineFeed = true;
        }
      }
      start = index + 1;
      const message = this.#line(line);
      if (message) messages.push(message);
    }
    this.#buffer = this.#buffer.slice(start);
    return messages;
  }

  /** Forgets a half-read event, for a new connection. `lastEventId` stays. */
  reset(): void {
    this.#buffer = "";
    this.#event = "";
    this.#data = [];
    this.#id = null;
    this.#hasData = false;
    this.#skipLineFeed = false;
  }

  #line(line: string): SseMessage | null {
    if (line === "") return this.#dispatch();
    if (line.startsWith(":")) return null;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    switch (field) {
      case "event":
        this.#event = value;
        break;
      case "data":
        this.#data.push(value);
        this.#hasData = true;
        break;
      case "id":
        if (!value.includes("\u0000")) this.#id = value;
        break;
      default:
        // `retry:` and unknown fields: the stream client keeps its own backoff.
        break;
    }
    return null;
  }

  #dispatch(): SseMessage | null {
    const id = this.#id;
    if (id !== null) this.lastEventId = id;
    const message = this.#hasData ? { event: this.#event || "message", data: this.#data.join("\n"), id } : null;
    this.#event = "";
    this.#data = [];
    this.#id = null;
    this.#hasData = false;
    return message;
  }
}
