import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { cn } from "@otterflo/ui/lib/utils";
import type { UndoQuestion } from "./undo-run";

/*
 * The one question Undo asks. It draws itself when it is asked, so that every page with an Undo
 * has it without carrying it along.
 */

/** Long enough for the dialog to fade out. */
const CLOSING_MS = 300;

/** Asks, and answers what the person chose. Esc and Cancel say no. */
export function askToUndo(question: UndoQuestion): Promise<boolean> {
  return new Promise((resolve) => {
    const place = document.body.appendChild(document.createElement("div"));
    const root = createRoot(place);
    root.render(
      <Question
        question={question}
        onAnswer={(isYes) => {
          resolve(isYes);
          setTimeout(() => {
            root.unmount();
            place.remove();
          }, CLOSING_MS);
        }}
      />,
    );
  });
}

function Question({ question, onAnswer }: { question: UndoQuestion; onAnswer: (isYes: boolean) => void }) {
  const [isOpen, setOpen] = useState(true);
  const answer = (isYes: boolean) => {
    if (!isOpen) return;
    setOpen(false);
    onAnswer(isYes);
  };
  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => (open ? undefined : answer(false))}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{question.title}</AlertDialogTitle>
          {question.text ? <AlertDialogDescription>{question.text}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {question.files.length > 0 ? (
          <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-md border border-border px-3 py-2 text-sm">
            {question.files.map((file, index) => (
              // Two files can have had the same place, one after the other.
              <li key={index} className="flex flex-col" title={file.path}>
                <span className={cn("truncate", file.stays && "text-muted-foreground")}>{file.name}</span>
                {file.note ? <span className="text-xs text-muted-foreground">{file.note}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={question.deletes ? "destructive" : "default"} shortcut={question.deletes ? "mod+backspace" : "mod+enter"} onClick={() => answer(true)}>
            {question.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
