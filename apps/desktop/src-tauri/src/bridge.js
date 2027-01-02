// window.otterfloDesktop (contracts/desktop.md, "The bridge"), defined by the Otterflo app in
// pages from its configured address only. Every method returns a promise; a refusal rejects
// with an Error whose `code` says why (`signed_out`, `not_a_drive`, `claude_not_found`, …), and,
// for an `invalid` form, whose `field` says which (`name`, `command`, `env.0`).
//
// When something changes (an account signs in, a drive turns on, Claude Code edits a file), the
// app dispatches `otterflo-desktop` on window with `detail.what`: "accounts", "drives",
// "claude-code", "sync", "mac-runs", "navigate" (with `detail.page`) or "notification" (with
// `detail.id`: the person clicked a notification `notify` showed).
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
      const error = Object.assign(new Error(detail.message || "Something went wrong."), { code: detail.code || "failed" });
      if (typeof detail.field === "string") error.field = detail.field;
      throw error;
    }
  };

  const bridge = Object.freeze({
    // Accounts
    platform: () => call("platform"),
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
    openTerminal: (path) => call("openTerminal", path),
    // Workspace folders (D18a, D18b)
    folderPlan: (workspaceId, path, options) => call("folderPlan", workspaceId, path ?? null, options ?? null),
    chooseFolder: (path) => call("chooseFolder", path ?? null),
    setFolder: (workspaceId, path, options) => call("setFolder", workspaceId, path ?? null, options ?? null),
    folderStatus: (workspaceId, options) => call("folderStatus", workspaceId, options ?? null),
    pullRepo: (workspaceId, path, options) => call("pullRepo", workspaceId, path, options ?? null),
    cloneRepo: (workspaceId, path, options) => call("cloneRepo", workspaceId, path, options ?? null),
    // A repo's private files on this computer: names of files and keys only.
    privateFiles: (workspaceId, path, options) => call("privateFiles", workspaceId, path, options ?? null),
    addPrivateFiles: (workspaceId, path, files, uses, options) => call("addPrivateFiles", workspaceId, path, files, uses, options ?? null),
    removePrivateFile: (workspaceId, path, file, options) => call("removePrivateFile", workspaceId, path, file, options ?? null),
    notNowPrivateFiles: (workspaceId, path, files, options) => call("notNowPrivateFiles", workspaceId, path, files, options ?? null),
    choosePrivateFile: (workspaceId, path, options) => call("choosePrivateFile", workspaceId, path, options ?? null),
    showPrivateFile: (workspaceId, path, file, options) => call("showPrivateFile", workspaceId, path, file, options ?? null),
    setLeftOut: (workspaceId, path, leftOut, options) => call("setLeftOut", workspaceId, path, leftOut, options ?? null),
    // Claude Code
    claudeCode: (options) => call("claudeCode", options ?? null),
    connect: (workspaceId, options) => call("connect", workspaceId, options ?? null),
    disconnect: (workspaceId, options) => call("disconnect", workspaceId, options ?? null),
    // Agents (contracts/agents-anywhere.md, "Connect, per agent")
    agents: (workspaceId, options) => call("agents", workspaceId, options ?? null),
    setAgentConnected: (workspaceId, agentId, on, options) => call("setAgentConnected", workspaceId, agentId, on, options ?? null),
    addMovedToInstructions: (workspaceId, path, options) => call("addMovedToInstructions", workspaceId, path, options ?? null),
    dismissMovedFile: (workspaceId, path, options) => call("dismissMovedFile", workspaceId, path, options ?? null),
    openIn: (workspaceId, app, options) => call("openIn", workspaceId, app ?? null, options ?? null),
    // The person's own MCP servers on this computer (src/local_servers): "On this computer" on the Plugins page.
    localServers: (workspaceId, options) => call("localServers", workspaceId, options ?? null),
    addLocalServer: (workspaceId, input, options) => call("addLocalServer", workspaceId, input, options ?? null),
    updateLocalServer: (workspaceId, serverId, input, options) => call("updateLocalServer", workspaceId, serverId, input, options ?? null),
    setLocalServerEnabled: (workspaceId, serverId, enabled, options) => call("setLocalServerEnabled", workspaceId, serverId, enabled, options ?? null),
    removeLocalServer: (workspaceId, serverId, options) => call("removeLocalServer", workspaceId, serverId, options ?? null),
    testLocalServer: (workspaceId, input, options) => call("testLocalServer", workspaceId, input, options ?? null),
    // This Mac
    syncStatus: (options) => call("syncStatus", options ?? null),
    pauseSync: (on) => call("pauseSync", on),
    // Run my tasks on this Mac (D19)
    macRuns: (workspaceId, options) => call("macRuns", workspaceId, options ?? null),
    setMacRuns: (workspaceId, on, options) => call("setMacRuns", workspaceId, on, options ?? null),
    setWhenAway: (workspaceId, whenAway, options) => call("setWhenAway", workspaceId, whenAway, options ?? null),
    setKeepAwake: (workspaceId, keepAwake, options) => call("setKeepAwake", workspaceId, keepAwake, options ?? null),
    installClaudeAdapter: (workspaceId, options) => call("installClaudeAdapter", workspaceId, options ?? null),
    installAdapter: (workspaceId, agent, options) => call("installAdapter", workspaceId, agent, options ?? null),
    // Antigravity on this Mac
    setAntigravity: (workspaceId, on, options) => call("setAntigravity", workspaceId, on, options ?? null),
    signInAntigravity: (workspaceId, options) => call("signInAntigravity", workspaceId, options ?? null),
    sendAntigravityCode: (workspaceId, code, options) => call("sendAntigravityCode", workspaceId, code, options ?? null),
    cancelAntigravitySignIn: (workspaceId, options) => call("cancelAntigravitySignIn", workspaceId, options ?? null),
    signOutAntigravity: (workspaceId, options) => call("signOutAntigravity", workspaceId, options ?? null),
    setAntigravityPath: (workspaceId, path, options) => call("setAntigravityPath", workspaceId, path ?? null, options ?? null),
    // Notifications: { id, title, body }; a click dispatches "notification" with its id.
    notify: (notice) => call("notify", notice ?? null),
  });

  // What the app's own window needs of a page, and the menu bar extra's actions: not part of the bridge.
  const shell = Object.freeze({
    // How high a page's top row is, for the Mac's traffic lights to stand in its middle (src/windows.rs).
    topRow: __OTTERFLO_TOP_ROW__,
    openWindow: (page) => call("shell.openWindow", page ?? null),
    hideMenuBar: () => call("shell.hideMenuBar"),
    resize: (height) => call("shell.resize", height),
    quit: () => call("shell.quit"),
    updates: () => call("shell.updates"),
    checkForUpdates: () => call("shell.checkForUpdates"),
  });

  // Zoom, as a browser does it (src/zoom.rs): ⌘ (Ctrl off the Mac) with + or =, −, 0, the
  // numpad's too. The app keeps the level for every window.
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.altKey || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return;
      const step =
        event.key === "+" || event.key === "=" || event.code === "NumpadAdd"
          ? "in"
          : event.key === "-" || event.code === "NumpadSubtract"
            ? "out"
            : event.key === "0" || event.code === "Numpad0"
              ? "actual"
              : null;
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      call("shell.zoom", step).catch(() => {});
    },
    true,
  );

  Object.defineProperty(window, "otterfloDesktop", { value: bridge, enumerable: false });
  Object.defineProperty(window, "otterfloDesktopShell", { value: shell, enumerable: false });
})();
