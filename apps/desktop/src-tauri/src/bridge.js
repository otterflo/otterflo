// window.otterfloDesktop (contracts/desktop.md, "The bridge"), defined by the Otterflo app in
// pages from its configured address only. Every method returns a promise; a refusal rejects
// with an Error whose `code` says why (`signed_out`, `not_a_drive`, `claude_not_found`, …).
//
// When something changes (an account signs in, a drive turns on, Claude Code edits a file), the
// app dispatches `otterflo-desktop` on window with `detail.what`: "accounts", "drives",
// "claude-code", "sync" or "navigate" (with `detail.page`).
(() => {
  const origin = __OTTERFLO_WEB_ORIGIN__;
  if (window.location.origin !== origin || "otterfloDesktop" in window) return;

  const call = async (method, ...args) => {
    const internals = window.__TAURI_INTERNALS__;
    if (!internals) throw Object.assign(new Error("The Otterflo app isn't ready."), { code: "unavailable" });
    try {
      return await internals.invoke("bridge", { method, args });
    } catch (failure) {
      const detail = failure && typeof failure === "object" ? failure : { message: String(failure) };
      throw Object.assign(new Error(detail.message || "Something went wrong."), { code: detail.code || "failed" });
    }
  };

  const bridge = Object.freeze({
    // Accounts
    accounts: () => call("accounts"),
    activeAccount: () => call("activeAccount"),
    switchAccount: (userId) => call("switchAccount", userId),
    addAccount: () => call("addAccount"),
    signOut: (userId) => call("signOut", userId),
    authHeader: () => call("authHeader"),
    // Drives
    drives: () => call("drives"),
    setDrive: (workspaceId, on, options) => call("setDrive", workspaceId, on, options ?? null),
    keepOnThisMac: (path, on) => call("keepOnThisMac", path, on),
    revealInFinder: (path) => call("revealInFinder", path),
    // Claude Code
    claudeCode: (options) => call("claudeCode", options ?? null),
    connect: (workspaceId, options) => call("connect", workspaceId, options ?? null),
    disconnect: (workspaceId, options) => call("disconnect", workspaceId, options ?? null),
    openIn: (workspaceId, app, options) => call("openIn", workspaceId, app ?? null, options ?? null),
    // This Mac
    syncStatus: () => call("syncStatus"),
    pauseSync: (on) => call("pauseSync", on),
  });

  // The menu bar extra's own actions: not part of the bridge.
  const shell = Object.freeze({
    openWindow: (page) => call("shell.openWindow", page ?? null),
    hideMenuBar: () => call("shell.hideMenuBar"),
    resize: (height) => call("shell.resize", height),
    quit: () => call("shell.quit"),
  });

  Object.defineProperty(window, "otterfloDesktop", { value: bridge, enumerable: false });
  Object.defineProperty(window, "otterfloDesktopShell", { value: shell, enumerable: false });
})();
