const encoder = new TextEncoder();

/**
 * Checks a file or folder name against the storage rules: 1–255 bytes of UTF-8, no `/` or
 * NUL, and not `.` or `..`. Returns a sentence describing the problem, or null.
 * (Uniqueness within the folder is checked by the server, case-insensitively.)
 */
export function nameProblem(name: string): string | null {
  if (name.trim() === "") return "Enter a name.";
  if (name === "." || name === "..") return `“${name}” can't be used as a name.`;
  if (name.includes("/")) return "Names can't contain “/”.";
  if (name.includes("\0")) return "That name has a character files can't use.";
  if (encoder.encode(name).length > 255) return "That name is too long.";
  return null;
}

/** `report.pdf` to `report 2.pdf`, `report 3.pdf`… until it is free. */
export function nextFreeName(name: string, isTaken: (candidate: string) => boolean): string {
  if (!isTaken(name)) return name;
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0;
  const stem = hasExtension ? name.slice(0, dot) : name;
  const extension = hasExtension ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem} ${n}${extension}`;
    if (!isTaken(candidate)) return candidate;
  }
}
