import { useEffect, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";

/**
 * For a field that saves when the cursor leaves it: it saves too when the page goes away under it, by
 * the browser's back button or a shortcut, where no field hears about it. `typed` is set by a change
 * and taken back by each save. `there` says whether the field is still on the page; what went wrong
 * after it left is said with `sayUnsaved`.
 */
export function useSaveOnLeave(save: () => void) {
  const typed = useRef(false);
  const there = useRef(false);
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    there.current = true;
    return () => {
      there.current = false;
      if (typed.current) latest.current();
    };
  }, []);
  return { typed, there };
}

export function sayUnsaved(message: string) {
  toast.error("Couldn't save your last change", { description: message });
}
