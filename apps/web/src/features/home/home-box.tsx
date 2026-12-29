import { useEffect, useLayoutEffect, useRef } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { showChat } from "@/features/chats/beside/moves";
import { Composer } from "@/features/chats/composer";
import { draftsOf, type DraftStore } from "@/features/chats/drafts";
import { SendRefusalNote } from "@/features/chats/send-refusal";
import { useChatComposer } from "@/features/chats/use-chat-composer";
import { useStillIn } from "./still-in";

/*
 * The message box on Home and on a team folder's page: the chat's own (features/chats/composer.tsx),
 * for a chat that doesn't exist yet. Its message goes out with everything the box shows and makes the
 * chat, which opens in Home, so the person stays where they are: a file opened from it opens beside it.
 * From a team folder's page, a tab in Home, the chat opens beside that tab. What is written here and
 * not sent is there again after every move, apart from the words for the chat panel's next new chat.
 */

/** Where Home's box keeps its words (features/chats/drafts.ts). */
export const HOME_DRAFT = "home";

export interface HomeBoxProps {
  /** Takes the focus when it turns true, and again for every new number. */
  autoFocus?: boolean | number;
  /**
   * Words the page puts in the box, such as a suggestion. They are selected when it takes the focus,
   * so typing replaces them, and they go with the page while the person leaves them as they are. What
   * the person wrote here before and never sent wins over the first ones; `onValueChange` says so.
   */
  value?: string;
  /** What is in the box now, whoever wrote it. */
  onValueChange?: (value: string) => void;
  /** The folder the chat works in, a team's or a project's, until the person picks another. A new one takes that pick back. */
  focusId?: string;
  /** What the empty box says. */
  placeholder?: string;
  /** Where its words are kept, for a page other than Home: a name for it. */
  draft?: string;
}

export function HomeBox({ autoFocus = false, value, onValueChange, focusId, placeholder, draft = HOME_DRAFT }: HomeBoxProps) {
  const { me, workspace } = useActiveWorkspace();
  const drafts = draftsOf(workspace.id);
  const stillIn = useStillIn(workspace.slug);
  const onChatMade = (chatId: string) => {
    // They may have gone to another workspace while the message was on its way: the chat stays in the list there.
    if (!stillIn()) return;
    // The person goes on writing there: in Home's place, or beside the page the box is on.
    drafts.focus(chatId);
    showChat(chatId);
  };
  const box = useChatComposer({ workspaceId: workspace.id, chat: null, onChatMade, focusId, draft });
  useGivenWords({ drafts, draft, value, onValueChange });
  useGivenFolder({ drafts, draft, focusId });

  return (
    // Its keys are its own (the microphone's, Stop's): the chat panel's box can be on the page too.
    <ShortcutScope className="w-full max-w-[840px] min-w-0 text-left">
      {box.refusal ? <SendRefusalNote key={box.refusal.text} refusal={box.refusal} email={me.user.email} onDismiss={box.dismissRefusal} /> : null}
      <Composer {...box.composer} placeholder={placeholder ?? box.composer.placeholder} autoFocus={autoFocus} />
    </ShortcutScope>
  );
}

/** What a page gave the box last, and the box it gave it to: a workspace's drafts, and where in them its words are. */
export interface GivenWords {
  drafts: DraftStore;
  draft: string;
  value: string;
}

/**
 * Whether the page's words go into the box now: the first ones into an empty box, and every new ones.
 * The person's own words come back as `value` too, so in a box of another workspace or another folder's
 * page the ones given before don't count: words never go where they weren't written.
 */
export function takesGivenWords(before: GivenWords | undefined, now: GivenWords): boolean {
  const { text } = now.drafts.get(now.draft);
  if (!before) return now.value !== "" && text === "";
  if (before.drafts !== now.drafts || before.draft !== now.draft) return false;
  return before.value !== now.value && text !== now.value;
}

/** The page's words in the box, and the box's words told to the page. */
function useGivenWords({ drafts, draft, value, onValueChange }: { drafts: DraftStore; draft: string; value: string | undefined; onValueChange: ((value: string) => void) | undefined }) {
  const page = useRef({ value, onValueChange });
  page.current = { value, onValueChange };
  const given = useRef<GivenWords>(undefined);
  useLayoutEffect(() => {
    if (value === undefined) return;
    const now = { drafts, draft, value };
    const takes = takesGivenWords(given.current, now);
    given.current = now;
    if (takes) drafts.suggest(draft, value);
  }, [drafts, draft, value]);
  // Told as the words change, so the page's answer is drawn together with them.
  useEffect(() => {
    const tell = () => {
      const { text } = drafts.get(draft);
      if (text !== (page.current.value ?? "")) page.current.onValueChange?.(text);
    };
    tell();
    return drafts.subscribe(tell);
  }, [drafts, draft]);
}

/** Another folder from the page takes the place of the one picked in the box. A box of another page or workspace keeps its own pick. */
function useGivenFolder({ drafts, draft, focusId }: { drafts: DraftStore; draft: string; focusId: string | undefined }) {
  const given = useRef({ drafts, draft, focusId });
  useEffect(() => {
    const before = given.current;
    given.current = { drafts, draft, focusId };
    if (before.drafts === drafts && before.draft === draft && before.focusId !== focusId) drafts.pick(draft, { folder: undefined });
  }, [drafts, draft, focusId]);
}
