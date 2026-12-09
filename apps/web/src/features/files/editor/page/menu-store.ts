import type { SuggestionKeyDownProps, SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import { useSyncExternalStore } from "react";

/*
 * The "/" and "@" menus (W65) are React lists that the editor drives: the suggestion plugin
 * keeps focus in the page and passes ↑ ↓ ↵ Esc here, and the list shows the state.
 */

export interface MenuState<T> {
  open: boolean;
  items: readonly T[];
  query: string;
  /** The highlighted item. */
  index: number;
  /** Where the typed trigger is on screen, to place the list under it. */
  rect: DOMRect | null;
}

const closed: MenuState<never> = { open: false, items: [], query: "", index: 0, rect: null };

export class MenuStore<T> {
  #state: MenuState<T> = closed;
  #listeners = new Set<() => void>();
  #pick: ((item: T) => void) | null = null;
  /** The trigger the menu is open for: its editor and the typed range. */
  protected trigger: Pick<SuggestionProps<T, T>, "editor" | "range"> | null = null;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = () => this.#state;

  #set(next: MenuState<T>) {
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }

  show(props: SuggestionProps<T, T>, keepIndex: boolean) {
    this.#pick = (item) => props.command(item);
    this.trigger = { editor: props.editor, range: props.range };
    const index = keepIndex && props.query === this.#state.query ? Math.min(this.#state.index, Math.max(0, props.items.length - 1)) : 0;
    this.#set({ open: true, items: props.items, query: props.query, index, rect: props.clientRect?.() ?? null });
  }

  /** Shows other items under the same trigger (the "/" menu's images). */
  replaceItems(items: readonly T[]) {
    this.#set({ ...this.#state, items, index: 0 });
  }

  hide() {
    this.#pick = null;
    this.trigger = null;
    if (this.#state.open) this.#set(closed);
  }

  highlight(index: number) {
    if (index !== this.#state.index) this.#set({ ...this.#state, index });
  }

  move(step: 1 | -1) {
    const count = this.#state.items.length;
    if (count) this.highlight((this.#state.index + step + count) % count);
  }

  pick(item: T | undefined = this.#state.items[this.#state.index]) {
    if (item !== undefined) this.#pick?.(item);
  }

  /** Keys while the menu is open: ↑ ↓ move, ↵ and Tab pick. Esc is the plugin's (it closes). */
  keyDown({ event }: SuggestionKeyDownProps): boolean {
    if (!this.#state.open) return false;
    if (event.key === "ArrowDown") {
      this.move(1);
      return true;
    }
    if (event.key === "ArrowUp") {
      this.move(-1);
      return true;
    }
    if ((event.key === "Enter" || event.key === "Tab") && this.#state.items.length) {
      this.pick();
      return true;
    }
    return false;
  }

  /** The suggestion plugin's `render`, wired to this store. */
  render(): NonNullable<SuggestionOptions<T, T>["render"]> {
    return () => ({
      onStart: (props) => this.show(props, false),
      onUpdate: (props) => this.show(props, true),
      onExit: () => this.hide(),
      onKeyDown: (props) => this.keyDown(props),
    });
  }
}

export function useMenu<T>(store: MenuStore<T>): MenuState<T> {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
