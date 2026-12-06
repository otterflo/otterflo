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

export type PresenceRoomStatus = "joining" | "joined" | "offline" | "closed";

type RoomClient = Pick<LiveClient, "openRoom" | "sendFrame">;

export class PresenceRoom implements RoomListener {
  readonly node: string;
  readonly awareness: awarenessProtocol.Awareness;
  readonly #doc = new Y.Doc();
  readonly #channel: AwarenessChannel;
  readonly #listeners = new Set<() => void>();
  #status: PresenceRoomStatus = "joining";
  #close: (() => void) | null = null;

  constructor(client: RoomClient, node: string) {
    this.node = node;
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
      this.#setStatus("joined");
      this.#channel.connected();
    } else if (message.t === "left" || message.t === "error") {
      this.#channel.disconnected();
      this.#setStatus("closed");
    }
  }

  onFrame(channel: LiveChannel, payload: Uint8Array): void {
    if (channel === CHANNEL_AWARENESS) this.#channel.receive(payload);
  }

  onDisconnect(): void {
    this.#channel.disconnected();
    if (this.#status !== "closed") this.#setStatus("offline");
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  destroy(): void {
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
