import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { AUTOSAVE_MS, retryDelay } from "@/features/files/editor/autosave";
import { skillKeys, skillsClient, useSkillsSettle } from "./api";
import type { Skill, SkillDetail } from "./types";

/*
 * What someone writes on a skill's page, on its way to the server. It is saved a moment after they
 * stop typing, on the version they wrote it on. Words that couldn't be saved are kept: until the next
 * try, until the person chose between theirs and someone else's, and also when they leave the page
 * and come back.
 */

/** The parts of a skill its page changes. */
export interface SkillWords {
  title?: string;
  description?: string;
  instructions?: string;
}

const PARTS = ["title", "description", "instructions"] as const;

type Seen = Pick<SkillDetail, "version" | "title" | "description" | "instructions">;

export type SkillSaveStatus = "saved" | "saving" | "unsaved" | "clash";

export interface SaverState {
  status: SkillSaveStatus;
  /** What the page shows: the skill as it was last read, with the words that wait on top. */
  shown: Seen;
}

export interface SaverDeps {
  patch: (words: SkillWords, baseVersion: number) => Promise<Skill>;
  read: () => Promise<SkillDetail>;
  /** The skill as it is now: after a save, or after someone else's change was read. */
  onRead?: (skill: Seen & Partial<Skill>) => void;
  /** The first try that failed, in its own words. The ones after it are quiet. */
  onFailed?: (error: unknown) => void;
}

export class SkillSaver {
  deps: SaverDeps;
  /** How many pages show it now. */
  pages = 0;
  #seen: Seen;
  #words: SkillWords = {};
  #theirs: SkillDetail | null = null;
  #busy = false;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #listeners = new Set<() => void>();
  #state: SaverState;

  constructor(skill: Seen, deps: SaverDeps) {
    this.deps = deps;
    this.#seen = skill;
    this.#state = { status: "saved", shown: skill };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  state = (): SaverState => this.#state;

  /** Whether anything still waits to be saved. */
  get waits(): boolean {
    return this.#busy || Object.keys(this.#words).length > 0;
  }

  /** The skill as it was just read. An answer older than the last save says nothing new, and words that wait stay. */
  see(skill: Seen): void {
    if (this.waits || skill.version < this.#seen.version) return;
    this.#seen = skill;
    this.#tell("saved");
  }

  change(words: SkillWords): void {
    this.#words = { ...this.#words, ...words };
    // Until the person chose, nothing is sent.
    if (this.#theirs) return this.#tell("clash");
    this.#failures = 0;
    this.#tell("saving");
    this.#soon(AUTOSAVE_MS);
  }

  /** Saves now what waits. */
  async flush(): Promise<void> {
    this.#stop();
    if (this.#busy || this.#theirs || Object.keys(this.#words).length === 0) return;
    this.#busy = true;
    this.#tell("saving");
    try {
      // The title by itself and last: one that is taken doesn't hold up the text.
      const { title, ...text } = this.#words;
      for (const words of [text, title === undefined ? {} : { title }] as SkillWords[]) {
        if (Object.keys(words).length === 0) continue;
        const saved = await this.#send(words);
        if (!saved) break;
        const left = { ...this.#words };
        for (const part of PARTS) if (part in words && left[part] === words[part]) delete left[part];
        this.#words = left;
        this.#failures = 0;
        this.#seen = { ...this.#seen, ...words, title: saved.title, description: saved.description, version: saved.version };
        this.deps.onRead?.({ ...saved, instructions: this.#seen.instructions });
      }
    } catch (error) {
      this.#failures += 1;
      if (this.#failures === 1) this.deps.onFailed?.(error);
    } finally {
      this.#busy = false;
    }
    if (this.#theirs) return this.#tell("clash");
    const more = Object.keys(this.#words).length > 0;
    this.#tell(this.#failures ? "unsaved" : more ? "saving" : "saved");
    if (more) this.#soon(retryDelay(this.#failures));
  }

  /** Saves the person's words over the other ones. */
  keepMine(): Promise<void> {
    if (this.#theirs) this.#seen = this.#theirs;
    this.#theirs = null;
    return this.flush();
  }

  /** Drops the person's words for the other ones. Gives them back, for an Undo. */
  showTheirs(): SkillWords {
    const mine = this.#words;
    if (this.#theirs) this.#seen = this.#theirs;
    this.#theirs = null;
    this.#words = {};
    this.#tell("saved");
    return mine;
  }

  /** Null: someone changed the same words, and the person has to choose. */
  async #send(words: SkillWords): Promise<Skill | null> {
    for (;;) {
      try {
        return await this.deps.patch(words, this.#seen.version);
      } catch (error) {
        if (!isApiError(error, "conflict")) throw error;
        const theirs = await this.deps.read();
        // A conflict that isn't about a newer version stays one: a title that is taken.
        if (theirs.version <= this.#seen.version) throw error;
        const same = PARTS.every((part) => this.#words[part] === undefined || theirs[part] === this.#seen[part] || theirs[part] === this.#words[part]);
        if (!same) {
          this.#theirs = theirs;
          return null;
        }
        // They changed another part of it: both stay.
        this.#seen = theirs;
        this.deps.onRead?.(theirs);
      }
    }
  }

  #soon(ms: number): void {
    this.#stop();
    this.#timer = setTimeout(() => void this.flush(), ms);
  }

  #stop(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #tell(status: SkillSaveStatus): void {
    this.#state = { status, shown: { ...this.#seen, ...this.#words } };
    for (const listener of this.#listeners) listener();
  }
}

/** The ones with words that wait, also after their page was left. In memory only, by person. */
const savers = new Map<string, SkillSaver>();

export function useSkillSaver(skill: SkillDetail): SaverState & { saver: SkillSaver } {
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const settle = useSkillsSettle(workspace.id);
  const key = `${me.user.id}:${workspace.id}:${skill.id}`;
  const deps: SaverDeps = {
    patch: (words, baseVersion) => skillsClient().patch(workspace.id, skill.id, { ...words, baseVersion }),
    read: () => skillsClient().get(workspace.id, skill.id),
    onRead: (read) => {
      queryClient.setQueryData(skillKeys.detail(workspace.id, skill.id), (old: SkillDetail | undefined) => (old ? { ...old, ...read } : old));
      settle();
    },
    onFailed: (error) => toast.error("Couldn't save the skill", { description: error instanceof Error ? error.message : undefined }),
  };
  const [saver] = useState(() => savers.get(key) ?? new SkillSaver(skill, deps));
  saver.deps = deps;
  useEffect(() => saver.see(skill), [saver, skill]);
  // Leaving the page saves what's left. What can't be saved is there again when the person comes back.
  useEffect(() => {
    savers.set(key, saver);
    saver.pages += 1;
    return () => {
      saver.pages -= 1;
      void saver.flush().finally(() => {
        if (saver.pages === 0 && !saver.waits && savers.get(key) === saver) savers.delete(key);
      });
    };
  }, [saver, key]);
  return { saver, ...useSyncExternalStore(saver.subscribe, saver.state, saver.state) };
}
