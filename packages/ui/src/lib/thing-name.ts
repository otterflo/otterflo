/** A thing's name, or "Untitled" where it has none, so its row still has something to press and to read aloud. */
export const thingName = (name: string): string => (name.trim() ? name : "Untitled")
