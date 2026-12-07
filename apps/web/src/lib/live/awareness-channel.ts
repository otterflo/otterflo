import * as awarenessProtocol from "y-protocols/awareness";

/*
 * A room's awareness over the live socket's channel 1 (contracts/live.md, "Awareness"): this tab's
 * own state goes out when it changes (at most every 100 ms; the server allows 20 a second per
 * session, across rooms), and again after every (re)join; other people's states come in. When the
 * socket drops, everyone else's states go: they arrive again with the next join.
 */

/** The origin of states that came from the server. */
export const REMOTE_AWARENESS = Symbol("live-remote-awareness");

export class AwarenessChannel {
  readonly awareness: awarenessProtocol.Awareness;
  readonly #send: (payload: Uint8Array) => boolean;
  readonly #throttleMs: number;
  #pending = new Set<number>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastSent = 0;
  #connected = false;
  readonly #onUpdate: (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => void;

  constructor(awareness: awarenessProtocol.Awareness, send: (payload: Uint8Array) => boolean, options: { throttleMs?: number } = {}) {
    this.awareness = awareness;
    this.#send = send;
    this.#throttleMs = options.throttleMs ?? 100;
    this.#onUpdate = ({ added, updated, removed }, origin) => {
      if (origin === REMOTE_AWARENESS) return;
      const own = this.awareness.clientID;
      if ([...added, ...updated, ...removed].includes(own)) this.#queue(own);
    };
    awareness.on("update", this.#onUpdate);
  }

  /**
   * Joined (again): say who this tab is and what it does. When this tab last left the room, or
   * joined it again, the server told everyone else its entry went, with a clock one past the
   * tab's; an entry with that clock or lower is ignored, so the state goes out two past it.
   */
  connected(): void {
    this.#connected = true;
    const own = this.awareness.clientID;
    const state = this.awareness.getLocalState();
    // Only a state that says who it is: the server drops entries without their session's user.
    if (!state?.user) return;
    const meta = this.awareness.meta.get(own);
    if (meta) meta.clock++;
    this.awareness.setLocalState(state);
    this.#queue(own, true);
  }

  /** The socket dropped: other people's states go until the next join. */
  disconnected(): void {
    this.#connected = false;
    this.#pending.clear();
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.awareness.clientID);
    if (others.length > 0) awarenessProtocol.removeAwarenessStates(this.awareness, others, REMOTE_AWARENESS);
  }

  /** An awareness update from the server. */
  receive(payload: Uint8Array): void {
    try {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, payload, REMOTE_AWARENESS);
    } catch {
      // A malformed update changes nothing.
    }
  }

  destroy(): void {
    this.awareness.off("update", this.#onUpdate);
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #queue(client: number, now = false): void {
    this.#pending.add(client);
    if (!this.#connected) return;
    const wait = now ? 0 : Math.max(0, this.#throttleMs - (Date.now() - this.#lastSent));
    if (this.#timer && !now) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flush(), wait);
  }

  #flush(): void {
    this.#timer = null;
    if (!this.#connected || this.#pending.size === 0) return;
    const clients = [...this.#pending];
    this.#lastSent = Date.now();
    if (this.#send(awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients))) {
      this.#pending.clear();
      return;
    }
    // Over the socket's awareness budget (or between sockets): again shortly.
    this.#timer = setTimeout(() => this.#flush(), this.#throttleMs);
  }

  /** The tab's session in its awareness state: the server drops entries that name another. */
  setSession(session: string | null): void {
    const state = this.awareness.getLocalState();
    if (state && state.session !== session) this.awareness.setLocalStateField("session", session);
  }
}
