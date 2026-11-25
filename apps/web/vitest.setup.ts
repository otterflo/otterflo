// Key chips read the platform from navigator: ⌘ on a Mac, Ctrl elsewhere (packages/ui
// lib/shortcuts.ts). In the "node" environment that is Node's own navigator, so the chips would
// differ between a Mac and the Linux dev container. Tests expect the Mac chips; pin the platform
// so they run the same everywhere. Tests that need another platform pass it explicitly.
Object.defineProperty(globalThis.navigator, "platform", { value: "MacIntel", configurable: true });
