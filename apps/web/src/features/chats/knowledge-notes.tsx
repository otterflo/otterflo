import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { MemoryNoteLine } from "@/features/memory/note-line";
import { memoryClient } from "@/features/memory/api";
import type { MemoryNote } from "@/features/memory/types";
import { SkillNoteLine } from "@/features/skills/note-line";
import { skillsClient } from "@/features/skills/api";
import type { SkillNote } from "@/features/skills/types";
import type { TimelineNote } from "./timeline";

/*
 * The memory and skill lines of a chat or a task's activity (contracts/memory.md, "The chat
 * line"; contracts/skills.md, "In chats and tasks"): what Otterflo remembered and what agents
 * saved as skills there, each with its Undo, placed in the timeline by its run or its time.
 * Each reader gets only the lines they may see: the API filters them.
 */

export type KnowledgeNote = TimelineNote & ({ type: "memory"; note: MemoryNote } | { type: "skill"; note: SkillNote });

/** The lines as the timeline takes them. */
export function knowledgeNotes(memory: readonly MemoryNote[] | undefined, skills: readonly SkillNote[] | undefined): KnowledgeNote[] {
  return [
    ...(memory ?? []).map((note): KnowledgeNote => ({ key: `memory-${note.id}`, at: note.at, runId: note.runId, type: "memory", note })),
    ...(skills ?? []).map((note): KnowledgeNote => ({ key: `skill-${note.id}`, at: note.at, runId: note.runId, type: "skill", note })),
  ];
}

/**
 * A chat's or a task's lines. They come after a run, so they're read again when a run ends, and
 * every half minute while the page is open (extraction saves after the chat goes quiet).
 */
export function useKnowledgeNotes(where: { chatId: string } | { taskId: string; workspaceId: string } | null, running: boolean): KnowledgeNote[] {
  const task = where && "taskId" in where ? where.taskId : null;
  const taskWorkspace = where && "taskId" in where ? where.workspaceId : "";
  const chat = where && "chatId" in where ? where.chatId : null;
  const memory = useQuery<MemoryNote[]>({
    queryKey: task ? ["tasks", taskWorkspace, task, "memory-notes"] : ["chats", chat ?? "", "memory-notes"],
    queryFn: () => (task ? memoryClient().taskNotes(task, taskWorkspace) : memoryClient().chatNotes(chat ?? "")),
    enabled: Boolean(where),
    retry: false,
    refetchInterval: 30_000,
  });
  const skills = useQuery<SkillNote[]>({
    queryKey: task ? ["tasks", taskWorkspace, task, "skill-notes"] : ["chats", chat ?? "", "skill-notes"],
    queryFn: () => (task ? skillsClient().taskNotes(task, taskWorkspace) : skillsClient().chatNotes(chat ?? "")),
    enabled: Boolean(where),
    retry: false,
    refetchInterval: 30_000,
  });
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) {
      void memory.refetch();
      void skills.refetch();
    }
    was.current = running;
  }, [running, memory, skills]);
  return knowledgeNotes(memory.data, skills.data);
}

/** One line, memory's or a skill's. */
export function KnowledgeNoteLine({ workspaceId, item }: { workspaceId: string; item: KnowledgeNote }) {
  return item.type === "memory" ? <MemoryNoteLine workspaceId={workspaceId} note={item.note} /> : <SkillNoteLine workspaceId={workspaceId} note={item.note} />;
}
