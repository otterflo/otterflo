// What a change looks like (contracts/git-changes.md, "Shapes"): plain JavaScript with types next
// to it (index.d.ts), so Node and the web app read it without a build step.

// stream D fills this in (specs/git-changes.md)
export function parsePatch(_text, _file) {
  throw new Error("@otterflo/diff: parsePatch is not built yet");
}

// stream D fills this in (specs/git-changes.md)
export function classify(_path, _stats) {
  throw new Error("@otterflo/diff: classify is not built yet");
}

// stream D fills this in (specs/git-changes.md)
export function gaps(_file) {
  throw new Error("@otterflo/diff: gaps is not built yet");
}
