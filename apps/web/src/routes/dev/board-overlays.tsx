import * as React from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@otterflo/ui/components/alert-dialog";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@otterflo/ui/components/sheet";
import { Toaster, toast } from "@otterflo/ui/components/sonner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Alert, AlertDescription, AlertTitle } from "@otterflo/ui/components/alert";
import {
  AlertCircleIcon,
  ArrowTurnBackwardIcon,
  Database01Icon,
  HugeiconsIcon,
  Link01Icon,
  SquareLock02Icon,
} from "@otterflo/ui/lib/icons";
import { BoardBody, Group, PinnedExamplesContext, Stage, useGalleryTheme } from "./gallery-kit";

/** Keeps a dialog open in the gallery without trapping focus or locking the page. */
const galleryOverlay = { open: true, modal: false, disablePointerDismissal: true } as const;

function useOverlayExample() {
  const pinned = React.useContext(PinnedExamplesContext);
  const [open, setOpen] = React.useState(false);
  return {
    pinned,
    root: pinned ? galleryOverlay : { open, onOpenChange: setOpen },
    content: pinned ? { initialFocus: false, finalFocus: false } as const : {},
    close: () => setOpen(false),
  };
}

function OverlayStage({ height, children }: { height: number; children: React.ReactNode }) {
  const pinned = React.useContext(PinnedExamplesContext);
  return pinned ? <Stage height={height}>{children}</Stage> : <div>{children}</div>;
}

function ShareDialog() {
  const example = useOverlayExample();
  return (
    <OverlayStage height={300}>
      <Dialog {...example.root}>
        {!example.pinned && <DialogTrigger render={<Button variant="outline" />}>Share this chat</DialogTrigger>}
        <DialogContent {...example.content}>
          <DialogHeader>
            <DialogTitle>Share this chat</DialogTitle>
            <DialogDescription>Accounts likely to churn</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <Input defaultValue="Sam, Robin" aria-label="People" className="flex-1" />
              <Select defaultValue="reply" items={{ view: "Can view", reply: "Can reply" }}>
                <SelectTrigger className="w-[120px]" aria-label="Access">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="view">Can view</SelectItem>
                  <SelectItem value="reply">Can reply</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.75} className="size-3.5" />
              Rows from prod database stay hidden from Robin.
            </div>
          </div>
          <DialogFooter className="sm:justify-between">
            <Button variant="link" className="-ml-2" onClick={example.close}>
              <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} data-icon="inline-start" />
              Copy link
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" shortcut="escape" onClick={example.close}>
                Cancel
              </Button>
              <Button shortcut="mod+enter" onClick={example.close}>Share</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </OverlayStage>
  );
}

function RewindAlert() {
  const example = useOverlayExample();
  return (
    <OverlayStage height={260}>
      <AlertDialog {...example.root}>
        {!example.pinned && <AlertDialogTrigger render={<Button variant="outline" />}>Rewind changes</AlertDialogTrigger>}
        <AlertDialogContent {...example.content}>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>Rewind 12 changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Claude Code's edits to customer tracking.xlsx go back to 9:12. You can redo them from history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" shortcut="mod+backspace" onClick={example.close}>
              Rewind
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OverlayStage>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center border-b border-border">
      <span className="w-[104px] shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 text-sm">{children}</span>
    </div>
  );
}

function FileSheet() {
  const example = useOverlayExample();
  return (
    <OverlayStage height={460}>
      <Sheet {...example.root}>
        {!example.pinned && <SheetTrigger render={<Button variant="outline" />}>Show file details</SheetTrigger>}
        <SheetContent {...example.content}>
          <SheetHeader>
            <SheetTitle>customer tracking.xlsx</SheetTitle>
            <SheetDescription>Details</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <DetailRow label="Folder">
              <TeamSquare color="red" icon={Database01Icon} size={16} />
              customer data
            </DetailRow>
            <DetailRow label="Owner">
              <Avatar size="xs">
                <AvatarFallback>A</AvatarFallback>
              </Avatar>
              Alex Morgan
            </DetailRow>
            <DetailRow label="Last change">
              <AgentTile size="sm" />
              Claude Code for Alex
            </DetailRow>
            <DetailRow label="Shared with">3 people, 1 channel</DetailRow>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={example.close}>Version history</Button>
            <Button shortcut="mod+enter" onClick={example.close}>Share</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </OverlayStage>
  );
}

function Toasts() {
  const theme = useGalleryTheme();
  const toasterId = `gallery-${theme}`;
  React.useEffect(() => {
    const options = { toasterId, duration: Number.POSITIVE_INFINITY };
    const ids = [
      toast("Claude Code finished", {
        ...options,
        description: "12 cells in customer tracking.xlsx",
        icon: <AgentTile />,
        action: { label: "Review", onClick: () => {} },
      }),
      toast.success("Link copied", options),
      toast.error("2 files didn't sync", { ...options, action: { label: "Retry", onClick: () => {} } }),
    ];
    return () => ids.forEach((id) => toast.dismiss(id));
  }, [toasterId]);
  return (
    <Stage height={250}>
      <Toaster id={toasterId} theme={theme} expand visibleToasts={3} offset={16} />
    </Stage>
  );
}

function Alerts() {
  return (
    <div className="flex max-w-[520px] flex-col gap-3">
      <Alert icon={<HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.5} />}>
        <AlertTitle>Rows from prod database stay hidden</AlertTitle>
        <AlertDescription>Robin sees the answer, not the rows.</AlertDescription>
      </Alert>
      <Alert variant="warning">
        <AlertTitle>Waiting for Sam</AlertTitle>
        <AlertDescription>Sam has to approve the Notion account first.</AlertDescription>
      </Alert>
      <Alert variant="destructive" icon={<HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} />}>
        <AlertTitle>2 files didn't sync</AlertTitle>
        <AlertDescription>They stay on this computer until the connection is back.</AlertDescription>
      </Alert>
    </div>
  );
}

export function OverlaysBoard() {
  return (
    <BoardBody>
      <Group title="Dialog and alert dialog" note="Radius 12 on a 10% scrim. One blue action, bottom right. Alerts ask one question.">
        <ShareDialog />
        <RewindAlert />
      </Group>
      <Group title="Sheet" note="Sheets hold detail behind a click, docked right at 360.">
        <FileSheet />
      </Group>
      <Group title="Toast" note="Bottom right, 360 wide. One line when it can be, one action at most.">
        <Toasts />
      </Group>
      <Group title="Alert" note="Use a neutral border for information and a yellow triangle for warnings.">
        <Alerts />
      </Group>
    </BoardBody>
  );
}
