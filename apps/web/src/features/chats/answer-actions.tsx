import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowRight01Icon,
  Bug02Icon,
  Copy01Icon,
  Globe02Icon,
  HugeiconsIcon,
  Link01Icon,
  MessageMultiple01Icon,
  MoreHorizontalIcon,
  TextIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Message, MessageRating } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { emptyTree, nodeAtPath } from "@/lib/tree/tree-state";
import { openingHref, openingOf, ownOpening, useCurrentActivity } from "@/shell/open-item";
import { cloudLinkQuery } from "@/features/cloud/api";
import { FeedbackDialog } from "@/features/feedback/feedback-dialog";
import { FileIcon } from "@/features/files/file-icon";
import { catalogQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { applyRating, chatsApi } from "./api";
import { logoSources, runSources, SOURCE_KIND_LABELS, sourcesLabel, type AnswerSource } from "./answer-sources";
import { messageAnswer, plainText, runAnswer, type Answer } from "./answer-text";
import { ChatItemsProvider } from "./chat-markdown";
import { openHere } from "./item-cards/item-card";
import { useChatItems } from "./item-cards/item-context";
import type { RunState } from "./run-state";
import { copyChatLink } from "./share-dialog";

/*
 * The row under a finished agent answer: Copy, Good answer, Bad answer and ··· at the left, and at
 * the right what the run used ("2 sources ›" with up to three small logos), which opens the list.
 * It shows while the pointer or the keyboard is on the turn (always on a touch screen) and keeps
 * its room, so nothing moves. The thumbs are the reader's own and toggle; the chosen one turns gray,
 * never bolder. ··· holds what the app already does: copy as plain text, the chat in Chats, its
 * link, and Report a problem (hosted Otterflo's feedback form, with the answer attached). Not while
 * the run works, and not on answers hidden from the reader or on a run that failed: runAnswer says
 * when there is an answer.
 */

/** Saves the reader's rating (null takes it back): the API, unless a gallery gives its own. */
export const AnswerRatingContext = createContext<(chatId: string, messageId: string, rating: MessageRating | null) => Promise<unknown>>(chatsApi.rateMessage);

/** A run's answer, once it is done, with what the run used. */
export function RunAnswerActions({ run, replies, openPath }: { run: RunState; replies: readonly Message[]; openPath: (path: string) => void }) {
  const workspaceId = useContext(ActiveWorkspaceContext)?.workspace.id ?? null;
  const answer = runAnswer(run, replies);
  const sources = answer ? runSources(run) : [];
  // The catalog's names for the plugins it used ("Google Ads", not "google-ads"), when it used any.
  const usedPlugins = sources.some((source) => source.kind === "plugin");
  const catalog = useQuery({ ...catalogQuery(workspaceId ?? ""), enabled: Boolean(workspaceId) && usedPlugins, retry: false });
  if (!answer) return null;
  const names = catalog.data ? new Map(catalog.data.entries.map((entry) => [entry.provider, entry.name])) : null;
  return <AnswerActions answer={answer} sources={names ? runSources(run, names) : sources} openPath={openPath} />;
}

/** An agent's message with no run (an older server's). */
export function MessageAnswerActions({ message }: { message: Message }) {
  const answer = messageAnswer(message);
  return answer ? <AnswerActions answer={answer} /> : null;
}

/** In the space between two turns, so an answer and what follows it stay close while the row can't be seen. */
const ROW_PLACE = "-mx-[5px] -mt-3 -mb-3 in-data-turn-parts:-mt-2 pointer-coarse:-mx-[9px]";
const ROW_SHOWS =
  "opacity-0 transition-opacity motion-reduce:transition-none group-hover/turn:opacity-100 has-[:focus-visible]:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100";

export function AnswerActions({ answer, sources = [], openPath }: { answer: Answer; sources?: readonly AnswerSource[]; openPath?: (path: string) => void }) {
  return (
    <ChatItemsProvider>
      {/* The buttons' padding sits outside the column, so the icons line up with the answer's text. */}
      <div role="group" aria-label="Answer actions" className={cn("flex min-h-6 min-w-0 items-center gap-0.5 pointer-coarse:gap-1", ROW_PLACE, ROW_SHOWS)}>
        <IconAction label="Copy" icon={Copy01Icon} onClick={() => copyText(answer.text)} />
        {answer.message ? <Thumbs message={answer.message} /> : null}
        <MoreMenu answer={answer} />
        {sources.length > 0 ? <SourcesChip sources={sources} openPath={openPath} /> : null}
      </div>
    </ChatItemsProvider>
  );
}

function copyText(text: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("Couldn't copy"),
  );
}

/** Room for a finger. */
const TOUCH = "pointer-coarse:size-8";

function IconAction({ label, icon, onClick, pressed }: { label: string; icon: IconSvgElement; onClick: () => void; pressed?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
            // The chosen thumb is selected like anything else: gray under it, its icon in ink.
            className={cn(TOUCH, "aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:hover:bg-selected-hover aria-pressed:focus-visible:bg-selected-hover")}
          />
        }
      >
        <HugeiconsIcon icon={icon} strokeWidth={1.6} aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Good answer and Bad answer: the reader's own, saved at once; clicking the chosen one again takes it back. */
function Thumbs({ message }: { message: Message }) {
  const save = useContext(AnswerRatingContext);
  const queryClient = useQueryClient();
  // What the reader just chose, until the chat's messages say it too.
  const [chosen, setChosen] = useState<{ rating: MessageRating | null } | null>(null);
  const rating = chosen ? chosen.rating : (message.myRating ?? null);
  const rate = (value: MessageRating) => {
    const next = rating === value ? null : value;
    setChosen({ rating: next });
    save(message.chatId, message.id, next).then(
      () => applyRating(queryClient, message.chatId, message.id, next),
      () => {
        setChosen(null);
        toast.error("Couldn't save your rating");
      },
    );
  };
  return (
    <>
      <IconAction label="Good answer" icon={ThumbsUpIcon} pressed={rating === "up"} onClick={() => rate("up")} />
      <IconAction label="Bad answer" icon={ThumbsDownIcon} pressed={rating === "down"} onClick={() => rate("down")} />
    </>
  );
}

/** ···: what else the app does with an answer. */
function MoreMenu({ answer }: { answer: Answer }) {
  const items = useChatItems();
  const from = useCurrentActivity();
  const slug = useContext(ActiveWorkspaceContext)?.workspace.slug ?? null;
  const [reporting, setReporting] = useState(false);
  const chatId = answer.chatId;
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" className={TOUCH} />} />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.6} aria-hidden />
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuItem onClick={() => copyText(plainText(answer.text))}>
            <HugeiconsIcon icon={TextIcon} strokeWidth={1.5} />
            Copy as plain text
          </DropdownMenuItem>
          {chatId && slug ? (
            <DropdownMenuItem onClick={() => copyChatLink(slug, { id: chatId })}>
              <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
              Copy link to the chat
            </DropdownMenuItem>
          ) : null}
          {/* Beside the files: the chat on its own page (a chat opens there whatever the tree holds). */}
          {chatId && items && from !== "chats" ? (
            <DropdownMenuItem onClick={() => items.open(ownOpening({ kind: "chat", chat: { id: chatId } }, { tree: items.tree ?? emptyTree }))}>
              <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
              Open in Chats
            </DropdownMenuItem>
          ) : null}
          <ReportItem onReport={() => setReporting(true)} />
        </DropdownMenuContent>
      </DropdownMenu>
      <FeedbackDialog open={reporting} kind="bug" attachment={{ label: "The answer", text: answer.text }} onOpenChange={setReporting} />
    </>
  );
}

/** Report a problem, where the feedback form goes privately to the Otterflo team (hosted Otterflo); a self-hosted server's links are public. */
function ReportItem({ onReport }: { onReport: () => void }) {
  const hosted = useQuery(cloudLinkQuery()).data?.mode === "hosted";
  if (!hosted) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onReport}>
        <HugeiconsIcon icon={Bug02Icon} strokeWidth={1.5} />
        Report a problem
      </DropdownMenuItem>
    </>
  );
}

/** "2 sources ›" with small logos: what the run used, which opens the list. */
function SourcesChip({ sources, openPath }: { sources: readonly AnswerSource[]; openPath?: (path: string) => void }) {
  const label = sourcesLabel(sources.length);
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${label}: what the agent used`}
        className="ml-auto flex h-6 min-w-0 cursor-default items-center gap-1.5 rounded-sm px-[5px] text-[12px] leading-4 text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground pointer-coarse:h-8 pointer-coarse:px-[9px]"
      >
        {logoSources(sources).map((source) => (
          <SourceLogo key={source.key} source={source} />
        ))}
        <span className="truncate">{label}</span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <ul aria-label="Sources" className="flex flex-col">
          {sources.map((source) => (
            <li key={source.key}>
              <SourceRow source={source} openPath={openPath} />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function SourceLogo({ source }: { source: AnswerSource }) {
  switch (source.kind) {
    case "plugin":
      return <ProviderTile provider={source.provider ?? ""} size={16} />;
    case "database":
      return <ProviderTile provider="postgres" connectedDatabase size={16} />;
    case "web":
    case "search":
      return <HugeiconsIcon icon={Globe02Icon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
    case "file":
      return <FileIcon name={source.name} className="size-4 shrink-0" />;
  }
}

const ROW = "flex h-8 min-w-0 items-center gap-2.5 rounded-md px-2 text-sm text-foreground no-underline outline-none";

/** One thing the run used: its logo, name and kind; it opens where the app can open it. */
function SourceRow({ source, openPath }: { source: AnswerSource; openPath?: (path: string) => void }) {
  const items = useChatItems();
  const live = useTreeState();
  const from = useCurrentActivity();
  const slug = useContext(ActiveWorkspaceContext)?.workspace.slug ?? null;
  const tree = items?.tree ?? live;
  const body: ReactNode = (
    <>
      <SourceLogo source={source} />
      <span className="min-w-0 flex-1 truncate">{source.name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{SOURCE_KIND_LABELS[source.kind]}</span>
    </>
  );
  const link = cn(ROW, "hover:bg-accent focus-visible:bg-accent");
  if (source.url) {
    return (
      <a href={source.url} target="_blank" rel="noreferrer noopener" title={source.url} className={link}>
        {body}
      </a>
    );
  }
  const context = { tree, chat: items?.chatId };
  const node = source.path && tree.loaded ? nodeAtPath(tree, source.path) : undefined;
  if (slug && source.path && node) {
    const opening = openingOf(from, { kind: "node", node }, context);
    return (
      <a href={openingHref(slug, opening)} title={source.path} onClick={(event) => openHere(event, () => (openPath ? openPath(source.path!) : items?.open(opening)))} className={link}>
        {body}
      </a>
    );
  }
  if (slug && items && source.sourceId) {
    const opening = openingOf(from, { kind: "database", source: { id: source.sourceId, name: source.name } }, context);
    return (
      <a href={openingHref(slug, opening)} onClick={(event) => openHere(event, () => items.open(opening))} className={link}>
        {body}
      </a>
    );
  }
  return <div className={ROW}>{body}</div>;
}
