/*
 * A file let go where nothing takes it. The browser would open it in the app's place, and in the Otterflo
 * app the whole window would go to it. Here it does nothing, and the pointer says so while it is held.
 */

const isFileField = (target: EventTarget | null) => (target as { matches?: (selector: string) => boolean } | null)?.matches?.("input[type=file]") === true;

/** Listens last, so whatever takes files (a folder, the message box, an editor) has answered by then. */
export function holdStrayDrops(target: Pick<Window, "addEventListener">): void {
  const hold = (event: DragEvent) => {
    const data = event.dataTransfer;
    if (event.defaultPrevented || !data || !Array.from(data.types).includes("Files") || isFileField(event.target)) return;
    event.preventDefault();
    data.dropEffect = "none";
  };
  target.addEventListener("dragover", hold);
  target.addEventListener("drop", hold);
}
