import { describe, expect, it } from "vitest";
import type { LocalServer } from "../local-bridge";
import { bridgeErrorField, desktopLocalServers, localServersStale } from "../local-bridge";
import { checkForm, commandLine, emptyForm, entryName, formEnvIndex, formFromServer, inputFromForm, joinArgs, newEnvRow, probeLine, splitArgs, type LocalForm } from "../local-model";

const ACME: LocalServer = {
  id: "lm_1",
  name: "Acme CRM",
  entry: "acme-crm",
  command: "npx",
  args: ["-y", "@acme/mcp-server", "--region", "us east"],
  env: [
    { name: "ACME_REGION", value: "us", secret: false },
    { name: "ACME_TOKEN", value: null, secret: true },
  ],
  enabled: true,
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
};

function form(partial: Partial<LocalForm>): LocalForm {
  return { ...emptyForm(), name: "Notes", command: "uvx", ...partial };
}

describe("arguments", () => {
  it("splits like a shell, keeping quoted parts together", () => {
    expect(splitArgs("-y @acme/mcp-server --region \"us east\"")).toEqual(["-y", "@acme/mcp-server", "--region", "us east"]);
    expect(splitArgs("  a   b  ")).toEqual(["a", "b"]);
    expect(splitArgs("--name='Sam Taylor' x\\ y \"\"")).toEqual(["--name=Sam Taylor", "x y", ""]);
    expect(splitArgs("\"say \\\"hi\\\"\"")).toEqual(['say "hi"']);
    expect(splitArgs("")).toEqual([]);
  });

  it("joins back to a line that splits the same", () => {
    for (const args of [ACME.args, ["", "a b", 'say "hi"', "back\\slash", "it's"]]) {
      expect(splitArgs(joinArgs(args))).toEqual(args);
    }
    expect(joinArgs(["-y", "@acme/mcp"])).toBe("-y @acme/mcp");
    expect(commandLine(ACME)).toBe('npx -y @acme/mcp-server --region "us east"');
    expect(commandLine({ command: "acme-mcp", args: [] })).toBe("acme-mcp");
  });
});

describe("the form", () => {
  it("edits a saved server without showing its secret, and keeps it when left empty", () => {
    const edit = formFromServer(ACME);
    expect(edit.args).toBe('-y @acme/mcp-server --region "us east"');
    expect(edit.env.map((row) => [row.name, row.value, row.secret, row.saved])).toEqual([
      ["ACME_REGION", "us", false, false],
      ["ACME_TOKEN", "", true, true],
    ]);
    const input = inputFromForm(edit);
    expect(input).toEqual({
      name: "Acme CRM",
      command: "npx",
      args: ACME.args,
      env: [
        { name: "ACME_REGION", value: "us", secret: false },
        { name: "ACME_TOKEN", value: null, secret: true },
      ],
    });
    // A new value replaces it.
    const replaced = { ...edit, env: edit.env.map((row) => (row.secret ? { ...row, value: "sk-new" } : row)) };
    expect(inputFromForm(replaced).env[1]).toEqual({ name: "ACME_TOKEN", value: "sk-new", secret: true });
    expect(inputFromForm(edit, false).enabled).toBe(false);
  });

  it("leaves out rows with nothing in them", () => {
    const withBlank = form({ env: [newEnvRow(), newEnvRow({ name: "REGION", value: "us" })] });
    expect(inputFromForm(withBlank).env).toEqual([{ name: "REGION", value: "us", secret: false }]);
    // The app's env.0 is the form's second row.
    expect(formEnvIndex(withBlank, "env.0")).toBe("env.1");
    expect(formEnvIndex(withBlank, "command")).toBe("command");
  });

  it("checks what the app checks, in the app's words", () => {
    expect(checkForm(form({}))).toBeNull();
    expect(checkForm(form({ name: "" }))).toEqual({ field: "name", message: "Give it a name." });
    expect(checkForm(form({ name: "Otterflo" }))?.field).toBe("name");
    expect(checkForm(form({ name: "otterflo-notes" }))?.field).toBe("name");
    expect(checkForm(form({ name: "!!!" }))?.message).toBe("Use at least one letter or digit in the name.");
    expect(checkForm(form({ name: "acme crm" }), [ACME])).toEqual({ field: "name", message: "Acme CRM is already on this computer. Pick another name." });
    expect(checkForm(form({ name: "Acme-CRM" }), [ACME])?.field).toBe("name");
    // Editing itself is fine.
    expect(checkForm(form({ name: "Acme CRM" }), [ACME], "lm_1")).toBeNull();
    expect(checkForm(form({ command: " " }))?.field).toBe("command");
    expect(checkForm(form({ command: "npx -y acme" }))).toEqual({ field: "command", message: "Put only the program here, and its arguments below." });
    expect(checkForm(form({ command: "/Applications/Acme Tools/bin/acme-mcp" }))).toBeNull();
    expect(checkForm(form({ env: [newEnvRow({ name: "1TOKEN", value: "x" })] }))?.field).toBe("env.0");
    expect(checkForm(form({ env: [newEnvRow({ name: "A", value: "x" }), newEnvRow({ name: "A", value: "y" })] }))).toEqual({ field: "env.1", message: "A is set twice." });
    expect(checkForm(form({ env: [newEnvRow({ name: "TOKEN", secret: true })] }))).toEqual({ field: "env.0", message: "Give TOKEN a value." });
    expect(checkForm(form({ env: [newEnvRow({ name: "TOKEN", secret: true, saved: true })] }))).toBeNull();
  });

  it("names the entry as the app does", () => {
    expect(entryName("Acme CRM")).toBe("acme-crm");
    expect(entryName("  GitHub (work) ")).toBe("github-work");
    expect(entryName("Notes_v2!")).toBe("notes-v2");
    expect(entryName("a".repeat(80))).toHaveLength(40);
  });
});

describe("the Test's line", () => {
  it("says what started, or why not", () => {
    expect(probeLine({ ok: true, server: "acme 1.2.0", tools: [{ name: "a", title: null, description: null }], message: null, log: null })).toBe("acme 1.2.0 · 1 tool");
    expect(probeLine({ ok: true, server: null, tools: [], message: null, log: null })).toBe("Started · 0 tools");
    expect(probeLine({ ok: false, server: null, tools: [], message: "The server stopped before it answered.", log: "boom" })).toBe("The server stopped before it answered.");
  });
});

describe("the bridge", () => {
  it("is there only in an app with every local server method", () => {
    const base = Object.fromEntries(["accounts", "activeAccount", "switchAccount", "addAccount", "signOut", "authHeader", "drives", "setDrive", "keepOnThisMac", "revealInFinder", "claudeCode", "connect", "disconnect", "openIn", "syncStatus", "pauseSync"].map((name) => [name, () => undefined]));
    const local = Object.fromEntries(["localServers", "addLocalServer", "updateLocalServer", "setLocalServerEnabled", "removeLocalServer", "testLocalServer"].map((name) => [name, () => undefined]));
    expect(desktopLocalServers(null)).toBeNull();
    expect(desktopLocalServers(base as never)).toBeNull();
    expect(desktopLocalServers({ ...base, ...local } as never)).not.toBeNull();
  });

  it("reads the refusal's field and the changes that make the list stale", () => {
    expect(bridgeErrorField(Object.assign(new Error("Give it a name."), { code: "invalid", field: "name" }))).toBe("name");
    expect(bridgeErrorField(new Error("x"))).toBeNull();
    expect(localServersStale({ what: "agents" })).toBe(true);
    expect(localServersStale({ what: "drives" })).toBe(true);
    expect(localServersStale({ what: "sync" })).toBe(false);
    expect(localServersStale(null)).toBe(false);
  });
});
