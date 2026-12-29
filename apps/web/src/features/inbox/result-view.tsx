import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { atTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { firstName, untilTime } from "@/features/chats/format";
import type { InboxReviewRoutine } from "./api";
import { useCheckResults } from "./check-results";
import { ItemBody, ItemFooter, ItemSheet } from "./item-page";
import { MainAnswer, OtherAnswer, useAnswer } from "./item-parts";
import type { ResultRow } from "./result-rows";
import type { InboxViewProps } from "./rows";
import { WhatItMade } from "./what-it-made";

/** A routine's result for the person named to check it: what the agent said, what it made, and Looks good (⌘↵). */
export function ResultView({ item: { review }, line, handled, onAnswered }: InboxViewProps<ResultRow>) {
  const { me } = useActiveWorkspace();
  const now = useNow();
  const { check, uncheck } = useCheckResults();
  const { answer, state } = useAnswer(onAnswered);
  const undo = useAnswer(() => undefined);
  const looksGood = () => void answer("check", () => check([review]), { failed: "Couldn't mark it checked" });
  return (
    <ItemBody title={line.title} tag={line.tag} detail={handled ? null : line.note}>
      <ItemSheet>
        <WhatItMade runId={review.runId} mine={review.routine?.holder?.userId === me.user.id} />
        <ItemFooter
          words={review.routine ? dueWords(review.routine, now) : null}
          after={
            <OtherAnswer {...undo.state("undo")} onClick={() => void undo.answer("undo", () => uncheck([review]), { failed: "Couldn't undo it" })}>
              Undo
            </OtherAnswer>
          }
        >
          <MainAnswer {...state("check")} onClick={looksGood}>
            Looks good
          </MainAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

/** "Check by 11:30 AM, then Sam": who gets it when nobody checked it by then. Once that passed, since when it is due. */
export function dueWords({ dueAt, late, backup }: Pick<InboxReviewRoutine, "dueAt" | "late" | "backup">, now: Date): string | null {
  if (!dueAt) return null;
  if (late || Date.parse(dueAt) <= now.getTime()) return `It was due ${atTime(dueAt, now)}`;
  return `Check by ${untilTime(dueAt, now)}${backup ? `, then ${firstName(backup.name)}` : ""}`;
}
