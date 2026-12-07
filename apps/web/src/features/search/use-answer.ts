import { useCallback, useEffect, useRef, useState } from "react";
import { isApiError } from "@/lib/http/errors";
import { type AnswerSource, streamAnswer } from "./answers-api";

/*
 * The answer above Search's results (contracts/search.md, "Answers"): one thread of turns, the
 * first asked for the query, the rest follow-ups in place. Asking again, a new query, stop and
 * leaving Search close the running stream, which cancels the answer on the server.
 */

/** `reading`: asked, nothing written yet. `answering`: its words are coming. */
export type TurnStatus = "reading" | "answering" | "done" | "failed" | "stopped";

export interface AnswerTurn {
  key: number;
  question: string;
  answerId: string | null;
  sources: AnswerSource[];
  text: string;
  status: TurnStatus;
  /** Why it failed. */
  message: string | null;
}

export interface AnswerThread {
  /** The query the thread was asked for; null before anything is asked. */
  query: string | null;
  turns: AnswerTurn[];
  /** One short line instead of an answer: a refusal (no model, a spent budget) or nothing found. */
  notice: { code: string; message: string } | null;
}

const EMPTY: AnswerThread = { query: null, turns: [], notice: null };

const isWorking = (turn: AnswerTurn) => turn.status === "reading" || turn.status === "answering";

export interface AnswerControls {
  thread: AnswerThread;
  /** A turn is reading or answering now. */
  running: boolean;
  /** Asks `question` for a new thread, canceling whatever runs. */
  ask: (question: string) => void;
  /** Asks a follow-up to the thread's last answer. */
  followUp: (question: string) => void;
  /** Cancels the running turn; what it wrote stays, marked stopped. */
  stop: () => void;
  /** Cancels and forgets the thread. */
  clear: () => void;
}

export function useAnswer(workspaceId: string, filters: { kind: string | null; team: string | null }): AnswerControls {
  const [thread, setThread] = useState<AnswerThread>(EMPTY);
  const running = useRef<AbortController | null>(null);
  const next = useRef(0);
  const { kind, team } = filters;

  // Leaving Search cancels.
  useEffect(() => () => running.current?.abort(), []);

  const start = useCallback(
    (question: string, parentId: string | null, fresh: boolean) => {
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      const key = ++next.current;
      const turn: AnswerTurn = { key, question, answerId: null, sources: [], text: "", status: "reading", message: null };
      setThread((previous) =>
        fresh
          ? { query: question, turns: [turn], notice: null }
          : { ...previous, notice: null, turns: [...previous.turns.filter((each) => each.status !== "stopped" || each.text), turn] },
      );
      const apply = (change: (turn: AnswerTurn) => AnswerTurn) => {
        if (controller.signal.aborted) return;
        setThread((previous) => ({ ...previous, turns: previous.turns.map((each) => (each.key === key ? change(each) : each)) }));
      };
      const drop = (notice: AnswerThread["notice"]) => {
        if (controller.signal.aborted) return;
        setThread((previous) => ({ ...previous, notice, turns: previous.turns.filter((each) => each.key !== key) }));
      };
      void streamAnswer(
        { workspaceId, q: question, kind, team, parentId },
        (event) => {
          switch (event.type) {
            case "answer.started":
              apply((each) => ({ ...each, answerId: event.answerId, sources: event.sources }));
              break;
            case "answer.delta":
              apply((each) => ({ ...each, status: "answering", text: each.text + event.text }));
              break;
            case "answer.completed":
              apply((each) => ({ ...each, status: "done", answerId: event.answerId, text: event.text }));
              break;
            case "answer.failed":
              apply((each) => ({ ...each, status: "failed", message: event.message }));
              break;
            case "answer.none":
              drop({ code: "none", message: event.message });
              break;
          }
        },
        controller.signal,
      )
        .then(() => apply((each) => (isWorking(each) ? { ...each, status: "failed", message: "The answer stopped. Ask again." } : each)))
        .catch((error: unknown) =>
          drop(isApiError(error) ? { code: error.code, message: error.message } : { code: "error", message: "Answers aren't available right now." }),
        )
        .finally(() => {
          if (running.current === controller) running.current = null;
        });
    },
    [workspaceId, kind, team],
  );

  const ask = useCallback((question: string) => start(question.trim(), null, true), [start]);

  const followUp = useCallback(
    (question: string) => {
      const parent = [...thread.turns].reverse().find((turn) => turn.status === "done" && turn.answerId);
      if (!parent || !question.trim()) return;
      start(question.trim(), parent.answerId, false);
    },
    [start, thread.turns],
  );

  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setThread((previous) => ({
      ...previous,
      turns: previous.turns.filter((turn) => !isWorking(turn) || turn.text).map((turn) => (isWorking(turn) ? { ...turn, status: "stopped" as const } : turn)),
    }));
  }, []);

  const clear = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setThread(EMPTY);
  }, []);

  return { thread, running: thread.turns.some(isWorking), ask, followUp, stop, clear };
}
