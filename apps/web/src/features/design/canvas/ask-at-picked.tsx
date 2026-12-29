import { AskHere } from "@otterflo/ui/components/ask-here";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { About } from "@/features/chats/beside/about";
import { columnBox } from "@/features/chats/beside/box";
import { useAskHere } from "@/features/chats/beside/use-ask-here";
import { DictationControl } from "@/features/chats/dictation/dictation-control";
import { insertDictation } from "@/features/chats/dictation/insert-text";
import { errorText } from "@/features/chats/format";
import { imagesFromPaste } from "@/features/chats/uploads";
import { addAskImages, askDraft, changeAskDraft, MAX_IMAGES, sendAskDraft, useAskDraft } from "./ask-draft";
import type { AskPlace } from "./ask-place";

/*
 * The box to ask in at what is picked on the canvas. It never takes the keyboard by itself: `/`, Tab, a
 * click and the menus' first item go into it, and Esc goes back to the canvas with the thing still picked.
 * What is sent goes to the chat beside the design, about the thing it points at. It lies beside the
 * canvas, not in it: a press in it picks and moves nothing there.
 */

export interface AskAtPickedHandle {
  /** Puts the keyboard in it, once it shows. */
  focus: () => void;
  hasKeyboard: () => boolean;
}

export function AskAtPicked({
  designId,
  about,
  place,
  hidden,
  upload,
  onLeave,
  canvas,
  ref,
}: {
  designId: string;
  /** The picked thing. Null with nothing to ask about here: nothing picked, or several things. */
  about: About | null;
  place: AskPlace | null;
  /** It moves, or something else is being done on the canvas. */
  hidden: boolean;
  /** Puts an image into the design; its node id. */
  upload: (file: File) => Promise<string | null>;
  /** The keyboard goes on from the canvas. */
  onLeave: () => void;
  /** The canvas's element. It zooms and moves under the box too. */
  canvas: () => HTMLElement | null;
  ref?: Ref<AskAtPickedHandle>;
}) {
  const { words, images, sending } = useAskDraft(designId);
  const ask = useAskHere();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [hasKeyboard, setHasKeyboard] = useState(false);
  const [wanted, setWanted] = useState(false);
  // Out of sight it goes too, unless somebody is typing in it: then it waits at the canvas's bottom.
  const shown = about !== null && place !== null && !hidden && (place.inView || hasKeyboard || wanted);

  useImperativeHandle(ref, () => ({
    focus: () => setWanted(true),
    hasKeyboard: () => box.current?.contains(document.activeElement) ?? false,
  }));

  useLayoutEffect(() => {
    if (shown && wanted) {
      field.current?.focus({ preventScroll: true });
      setWanted(false);
    }
    if (!shown && hasKeyboard) {
      setHasKeyboard(false);
      // Only if nothing else has taken it.
      if (!document.activeElement || document.activeElement === document.body || box.current?.contains(document.activeElement)) onLeave();
    }
  });
  // Asked for and with no place to stand: not later, when somebody has gone on.
  useEffect(() => {
    if (!wanted) return;
    const late = setTimeout(() => setWanted(false), 500);
    return () => clearTimeout(late);
  }, [wanted]);

  // A pinch or a scroll over the box is the canvas's. Not passive, so the page doesn't zoom too.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const scrolls = field.current && field.current.contains(event.target as Node) && field.current.scrollHeight > field.current.clientHeight + 1;
      if (scrolls && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      canvas()?.dispatchEvent(new WheelEvent(event.type, event));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [canvas]);

  async function send() {
    try {
      await sendAskDraft(designId, { upload, ask: (text, attachments) => ask({ text, about: about ?? undefined, attachments }) });
    } catch (error) {
      // A chat that is there says above its own box why it couldn't go.
      if (!columnBox.get()?.ready) toast.error("Your question didn't go out", { description: errorText(error) });
    }
  }

  const name = about?.parts?.[0]?.label;
  return (
    <div
      ref={box}
      data-ask-at={place?.side}
      inert={!shown}
      onFocus={() => setHasKeyboard(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHasKeyboard(false);
      }}
      // Its end next to the thing holds; when there is more to say than room, it grows over the thing, not over the strip.
      className={cn("pointer-events-none absolute z-10 flex", place?.side === "over" ? "flex-col" : "flex-col-reverse", !shown && "invisible")}
      style={place ? { left: place.left, width: place.width, top: place.top, height: place.bottom - place.top } : undefined}
    >
      <ShortcutScope className={cn("pointer-events-auto", place?.side === "under" && "mb-auto", place?.side === "over" && "mt-auto")}>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          hidden
          onChange={(event) => {
            addAskImages(designId, Array.from(event.target.files ?? []));
            event.target.value = "";
            setWanted(true);
          }}
        />
        <AskHere
          value={words}
          onChange={(next) => changeAskDraft(designId, { words: next })}
          onSend={() => void send()}
          onCancel={onLeave}
          sending={sending}
          placeholder={about?.placeholder ?? "Ask for a change"}
          label={name ? `Ask about ${name}` : "Ask"}
          arrow={place?.point ?? false}
          inputRef={field}
          onAddImage={images.length < MAX_IMAGES ? () => picker.current?.click() : undefined}
          onPaste={(event) => {
            const pasted = imagesFromPaste(event.clipboardData, new Date());
            if (pasted.length === 0) return;
            event.preventDefault();
            addAskImages(designId, pasted);
          }}
          mic={
            <>
              {images.map((image) => (
                <span key={image.url} className="group/image relative mr-1 size-7 shrink-0">
                  <img src={image.url} alt={image.file.name} className="size-7 rounded-md border border-line-raised object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove ${image.file.name}`}
                    disabled={sending}
                    onClick={() => {
                      changeAskDraft(designId, { images: askDraft(designId).images.filter((each) => each.url !== image.url) });
                      field.current?.focus({ preventScroll: true });
                    }}
                    className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border border-line-raised bg-card text-muted-foreground outline-none after:absolute after:-inset-1 hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
                  >
                    <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-2.5" />
                  </button>
                </span>
              ))}
              <DictationControl
                draftKey={`design:${designId}`}
                disabled={sending}
                returnFocus={field}
                onText={(text) => {
                  const now = askDraft(designId).words;
                  const { value, caret } = insertDictation(now, field.current?.selectionStart ?? now.length, field.current?.selectionEnd ?? now.length, text);
                  changeAskDraft(designId, { words: value });
                  requestAnimationFrame(() => {
                    field.current?.focus({ preventScroll: true });
                    field.current?.setSelectionRange(caret, caret);
                  });
                }}
              />
            </>
          }
        />
      </ShortcutScope>
    </div>
  );
}
