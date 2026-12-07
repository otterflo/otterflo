import * as awarenessProtocol from "y-protocols/awareness";
import * as Y from "yjs";
import { AwarenessChannel } from "./awareness-channel";
import type { JoinRequest, LiveClient, RoomListener } from "./live-client";
import { CHANNEL_AWARENESS, type LiveChannel, type RoomServerMessage } from "./protocol";

/*
 * A presence room (contracts/live.md, "Rooms"): awareness only, for any file. The design canvas
 * uses one for people's pointers and selected layers. Refused or left, it just goes quiet: the
 * file works as it does without live.
 */

export type PresenceRoomStatus = "joining" | "joined" | "closed";

type RoomClient = Pick<LiveClient, "openRoom" | "send" | "sendFrame" | "session">;

export class PresenceRoom implements RoomListener {
  readonly node: string;
  readonly awareness: awarenessProtocol.Awareness;
  readonly #doc = new Y.Doc();
  readonly #channel: AwarenessChannel;
  readonly #listeners = new Set<() => void>();
  #status: PresenceRoomStatus = "joining";
  #close: (() => void) | null = null;
  readonly #client: RoomClient;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #retries = 0;

  constructor(client: RoomClient, node: string) {
    this.node = node;
    this.#client = client;
    // Its local state starts empty; the screen that shows the file says who this tab is.
    this.awareness = new awarenessProtocol.Awareness(this.#doc);
    this.#channel = new AwarenessChannel(this.awareness, (payload) => client.sendFrame(CHANNEL_AWARENESS, node, payload));
    this.#close = client.openRoom(node, this);
  }

  get status(): PresenceRoomStatus {
    return this.#status;
  }

  joinRequest(): JoinRequest {
    return { kind: "presence" };
  }

  onMessage(message: RoomServerMessage): void {
    if (message.t === "room") {
      // Every `room` says who this tab is again: the server starts a session's entries over when
      // it joins again, and a `room` sent for an access change costs one small frame.
      this.#channel.setSession(this.#client.session);
      this.#channel.connected();
      this.#retries = 0;
      this.#setStatus("joined");
    } else if (message.t === "error" && message.code === "unavailable" && this.#status === "joining") {
      // The server is busy: ask again shortly.
      const wait = Math.min(30_000, 2_000 * 2 ** this.#retries++);
      if (this.#retry) clearTimeout(this.#retry);
      this.#retry = setTimeout(() => {
        this.#retry = null;
        if (this.#status === "joining") this.#client.send({ t: "join", node: this.node, ...this.joinRequest() });
      }, wait);
    } else if (message.t === "left" || (message.t === "error" && message.code !== "rate_limited" && message.code !== "invalid" && message.code !== "unavailable")) {
      this.#channel.disconnected();
      this.#setStatus("closed");
    }
  }

  onFrame(channel: LiveChannel, payload: Uint8Array): void {
    if (channel === CHANNEL_AWARENESS) this.#channel.receive(payload);
  }

  onDisconnect(): void {
    this.#channel.disconnected();
    if (this.#status !== "closed") this.#setStatus("joining");
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  destroy(): void {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    this.#close?.();
    this.#close = null;
    this.#channel.destroy();
    this.awareness.destroy();
    this.#doc.destroy();
    this.#listeners.clear();
  }

  #setStatus(status: PresenceRoomStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    for (const listener of [...this.#listeners]) listener();
  }
}
