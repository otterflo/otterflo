import { createPageKit } from "@/features/files/editor/page/extensions";
import { PageRoom, type PageRoomOptions } from "./page-room";
import { PageText } from "./page-text";

/*
 * Loaded on first use (./use-live-page.ts): the page room brings Yjs and the editor's schema, which
 * stay out of the app's first bundle like the page editor itself.
 */

let shared: PageText | null = null;

export function createPageRoom(options: Omit<PageRoomOptions, "text">): PageRoom {
  shared ??= new PageText(createPageKit());
  return new PageRoom({ ...options, text: shared });
}
