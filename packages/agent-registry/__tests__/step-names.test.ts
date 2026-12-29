import { describe, expect, it } from "vitest";
import { countedName, groupName, isPlanTool, partsText, stepKind, stepLine, stepName, type StepFacts } from "../step-names.js";
import tools from "../tools.json";

/*
 * What every agent's steps are called (the approved chat flow's NAMES table): Otterflo's own tools,
 * Claude Code's, and Codex's and OpenCode's as the runner and the Mac app name them. Each tool:
 * while it runs, once done, and several in a row. These run with the web app's tests.
 */

const otterflo = (name: string, title: string, extra: Partial<StepFacts> = {}): StepFacts => ({ tool: { name, server: "otterflo" }, title, ...extra });
const sandbox = (name: string, title: string, extra: Partial<StepFacts> = {}): StepFacts => ({ tool: { name, server: "sandbox" }, title, ...extra });
const agent = (name: string, title: string, extra: Partial<StepFacts> = {}): StepFacts => ({ tool: { name, server: "agent" }, title, ...extra });

/** [while it runs, once done] */
const names = (step: StepFacts) => [stepLine(step, "live"), stepLine(step, "done")];
const many = (step: StepFacts, count: number) => groupName(Array.from({ length: count }, () => step));

describe("your workspace", () => {
  it("names a search of the workspace by what it looked for", () => {
    const step = otterflo("search", 'Search "pricing"', { input: { query: "pricing" } });
    expect(names(step)).toEqual(['Searching your workspace for "pricing"', 'Searched your workspace for "pricing"']);
    expect(many(step, 3)).toBe("Searched your workspace 3 times");
  });

  it("names describe_folder and workspace_map by the folder they got to know", () => {
    expect(names(otterflo("describe_folder", "Describe /Marketing"))).toEqual(["Getting to know Marketing", "Got to know Marketing"]);
    expect(names(otterflo("workspace_map", "Map the workspace"))).toEqual(["Getting to know your workspace", "Got to know your workspace"]);
    expect(many(otterflo("describe_folder", "Describe /Marketing"), 2)).toBe("Got to know 2 folders");
  });
});

describe("tasks", () => {
  it("opens a task by its key, from its input, its title or its file's path", () => {
    expect(names(otterflo("get_task", "Get task", { input: { id: "MKT-1" } }))).toEqual(["Opening MKT-1", "Opened MKT-1"]);
    // The built-in agent's own title.
    expect(names(otterflo("get_task", "Read task MKT-1"))).toEqual(["Opening MKT-1", "Opened MKT-1"]);
    expect(names(otterflo("get_task", "Get task", { paths: ["/Marketing/tasks/MKT-1 Find 10 social media videos.md"] }))).toEqual(["Opening MKT-1", "Opened MKT-1"]);
    expect(many(otterflo("get_task", "Get task"), 3)).toBe("Opened 3 tasks");
    // The key is a part of its own, so the run view can open the task.
    expect(stepName(otterflo("get_task", "Read task MKT-1"), "live")).toEqual(["Opening ", { text: "MKT-1", taskId: "MKT-1" }]);
  });

  it("looks through a team's tasks, and counts them once done", () => {
    expect(names(otterflo("list_tasks", "List tasks", { input: { team: "Marketing" }, summary: "12 tasks" }))).toEqual([
      "Looking through Marketing's tasks",
      "Looked through 12 tasks",
    ]);
    expect(many(otterflo("list_tasks", "List tasks"), 3)).toBe("Looked through 3 lists");
  });

  it("creates a task by its title, and names it by its key once made", () => {
    expect(names(otterflo("create_task", 'Create task "Brief for the spring launch"', { summary: "MKT-5" }))).toEqual([
      'Creating "Brief for the spring launch"',
      "Created MKT-5",
    ]);
    expect(many(otterflo("create_task", "Create task"), 4)).toBe("Created 4 tasks");
  });

  it("moves a task to its new status", () => {
    expect(names(otterflo("update_task", "Update task", { input: { id: "MKT-1", status: "in_review" } }))).toEqual([
      "Moving MKT-1 to In review",
      "Moved MKT-1 to In review",
    ]);
    // By its name in the app, not the word in the file.
    expect(names(otterflo("update_task", "Update task", { input: { id: "MKT-1", status: "todo" } }))).toEqual(["Moving MKT-1 to To do", "Moved MKT-1 to To do"]);
    expect(names(otterflo("update_task", "Update task MKT-1"))).toEqual(["Updating MKT-1", "Updated MKT-1"]);
    expect(many(otterflo("update_task", "Update task"), 3)).toBe("Updated 3 tasks");
  });
});

describe("files", () => {
  it("reads a file: Otterflo's read_file, Claude Code's Read, the runner's read", () => {
    expect(names(otterflo("read_file", "Read /Marketing/brand.md"))).toEqual(["Reading brand.md", "Read brand.md"]);
    expect(names(agent("Read", "Read", { input: { file_path: "/work/Marketing/brand.md" } }))).toEqual(["Reading brand.md", "Read brand.md"]);
    expect(names(sandbox("read", "Read Marketing/brand.md", { paths: ["/Marketing/brand.md"] }))).toEqual(["Reading brand.md", "Read brand.md"]);
    expect(many(otterflo("read_file", "Read /Marketing/brand.md"), 3)).toBe("Read 3 files");
    // A workspace path is a part that opens the file; a sandbox's own path is only words.
    expect(stepName(otterflo("read_file", "Read /Marketing/brand.md"), "done")).toEqual(["Read ", { text: "brand.md", path: "/Marketing/brand.md" }]);
    expect(stepName(sandbox("read", "Read src/app.ts"), "done")).toEqual(["Read app.ts"]);
  });

  it("saves a file, with its new version", () => {
    expect(names(otterflo("write_file", "Save /Marketing/plan.md", { summary: "Saved version 4" }))).toEqual(["Saving plan.md", "Saved plan.md (version 4)"]);
    expect(names(agent("Write", "Write", { input: { file_path: "plan.md" } }))).toEqual(["Saving plan.md", "Saved plan.md"]);
    expect(many(otterflo("write_file", "Save /Marketing/plan.md"), 2)).toBe("Saved 2 files");
  });

  it("names the built-in agent's copies by their workspace file: in to the sandbox, and saved from it", () => {
    // contracts/builtin-agent.md, "Files in and out": the runner gives each its workspace path.
    const fetched = otterflo("fetch_file", "Copy /Finance/q4.csv into the sandbox", { paths: ["/Finance/q4.csv"], input: { from: "/Finance/q4.csv", to: "/home/agent/scratch/q4.csv" } });
    expect(names(fetched)).toEqual(["Copying q4.csv into the sandbox", "Copied q4.csv into the sandbox"]);
    expect(stepName(fetched, "done")).toEqual(["Copied ", { text: "q4.csv", path: "/Finance/q4.csv" }, " into the sandbox"]);
    // From its input or its title alone, as an older event has it.
    expect(names(otterflo("fetch_file", "Copy /Finance/q4.csv into the sandbox"))).toEqual(["Copying q4.csv into the sandbox", "Copied q4.csv into the sandbox"]);
    expect(names(otterflo("fetch_file", "Fetch file", { input: { from: "/Finance/q4.csv" } }))).toEqual(["Copying q4.csv into the sandbox", "Copied q4.csv into the sandbox"]);
    expect(many(fetched, 3)).toBe("Copied 3 files into the sandbox");
    expect(countedName(fetched.tool, 2, 3)).toBe("Copying file 2 of 3 into the sandbox");
    // save_file is a save like write_file's, and groups with them.
    const saved = otterflo("save_file", "Save /Finance/reports/q4-chart.png", { paths: ["/Finance/reports/q4-chart.png"], summary: "Saved version 2", input: { from: "/home/agent/scratch/q4-chart.png", to: "/Finance/reports/q4-chart.png" } });
    expect(names(saved)).toEqual(["Saving q4-chart.png", "Saved q4-chart.png (version 2)"]);
    expect(names(otterflo("save_file", "Save /Finance/reports/q4-chart.png", { summary: "Created version 1" }))).toEqual(["Saving q4-chart.png", "Saved q4-chart.png (version 1)"]);
    expect(stepKind(saved.tool)).toBe(stepKind({ name: "write_file", server: "otterflo" }));
    expect(groupName([saved, otterflo("write_file", "Save /Finance/notes.md")])).toBe("Saved 2 files");
  });

  it("edits a file, with the lines it changed when known", () => {
    expect(names(sandbox("edit", "Edit plan.md", { summary: "+12 −3" }))).toEqual(["Editing plan.md", "Edited plan.md (+12 −3)"]);
    expect(names(agent("Edit", "Edit", { input: { file_path: "/work/plan.md" } }))).toEqual(["Editing plan.md", "Edited plan.md"]);
    // Codex's patches, as the runner names them.
    expect(names(sandbox("patch", "Change 3 files"))).toEqual(["Editing 3 files", "Edited 3 files"]);
    const edits = ["+20 −4", "+28 −8"].map((summary) => sandbox("edit", "Edit plan.md", { summary }));
    expect(groupName([...edits, sandbox("edit", "Edit a.md"), sandbox("edit", "Edit b.md")])).toBe("Edited 4 files (+48 −12)");
  });

  it("looks in a folder: list_files, Glob", () => {
    expect(names(otterflo("list_files", "List /Marketing/campaigns"))).toEqual(["Looking in campaigns", "Looked in campaigns"]);
    expect(names(agent("Glob", "Glob", { input: { pattern: "**/*.md" } }))).toEqual(["Looking for **/*.md", "Looked for **/*.md"]);
    expect(many(otterflo("list_files", "List /Marketing/campaigns"), 3)).toBe("Looked in 3 folders");
  });

  it("searches files: search_files, Grep, and says what it found", () => {
    expect(names(otterflo("search_files", 'Search for "pricing"', { summary: "4 files" }))).toEqual(['Searching files for "pricing"', 'Found "pricing" in 4 files']);
    expect(names(sandbox("grep", 'Search files for "pricing"'))).toEqual(['Searching files for "pricing"', 'Searched files for "pricing"']);
    expect(many(sandbox("grep", 'Search files for "pricing"'), 3)).toBe("Searched files 3 times");
  });
});

describe("design", () => {
  it("adds an artboard, designs its parts, writes text and restyles layers", () => {
    expect(names(otterflo("design_create_artboard", 'Design create artboard "Home"', { input: { name: "Home" } }))).toEqual(["Adding the Home artboard", "Added Home"]);
    expect(many(otterflo("design_create_artboard", "x"), 3)).toBe("Added 3 artboards");
    expect(names(otterflo("design_write_html", "x", { input: { artboard: "Home" } }))).toEqual(["Designing Home", "Designed Home"]);
    expect(many(otterflo("design_write_html", "x", { input: { artboard: "Home" } }), 6)).toBe("Designed 6 parts of Home");
    expect(names(otterflo("design_set_text", "x"))).toEqual(["Writing text", "Wrote text"]);
    expect(many(otterflo("design_set_text", "x"), 5)).toBe("Wrote 5 pieces of text");
    expect(names(otterflo("design_update_styles", "x", { summary: "4 layers" }))).toEqual(["Restyling layers", "Restyled 4 layers"]);
    expect(groupName([otterflo("design_update_styles", "x", { summary: "4 layers" }), otterflo("design_update_styles", "x", { summary: "8 layers" })])).toBe("Restyled 12 layers");
  });

  it("says so when a whole artboard was deleted, not only layers, also among other changes", () => {
    const layers = otterflo("design_delete_nodes", "x", { input: { artboard: "Story", oids: ["a1b2c3", "d4e5f6"] } });
    const story = otterflo("design_delete_nodes", "x", { input: { artboard: "Story", oids: ["k3f9x2ab"] } });
    expect(names(layers)).toEqual(["Deleting layers", "Deleted layers"]);
    expect(names(otterflo("design_delete_nodes", "x"))).toEqual(["Deleting layers", "Deleted layers"]);
    expect(names(story)).toEqual(["Deleting an artboard", "Deleted an artboard"]);
    expect(many(layers, 3)).toBe("Changed layers 3 times");
    expect(many(story, 2)).toBe("Deleted 2 artboards");
    expect(groupName([layers, story, otterflo("design_move_nodes", "x", { input: { oids: ["a1b2c3"] } })])).toBe("Changed layers twice, deleted an artboard");
  });
});

describe("images", () => {
  it("names generate_image as it works and what it saved, for any agent (contracts/model-routing.md, \"Images\")", () => {
    // What it saved and its type, once its run said: never the saveTo it asked for.
    const saved = { path: "/Marketing/hero 2.jpg", mediaType: "image/jpeg" };
    expect(names(otterflo("generate_image", "Generate image", { input: { prompt: "An otter", saveTo: "/Marketing/hero.png" }, saved }))).toEqual(["Generating an image", "Generated hero 2.jpg (JPEG)"]);
    expect(stepName(otterflo("generate_image", "x", { input: { saveTo: "/Marketing/hero.png" }, saved: { path: "/Marketing/hero.png", mediaType: "image/png" } }))).toEqual([
      "Generated ",
      { text: "hero.png", path: "/Marketing/hero.png" },
      " (PNG)",
    ]);
    expect(names(otterflo("generate_image", "x", { input: { prompt: "An otter", saveTo: "/Marketing/hero.png" } }))).toEqual(["Generating an image", "Generated an image"]);
    expect(names(otterflo("generate_image", "x", { input: { prompt: "An otter" } }))).toEqual(["Generating an image", "Generated an image"]);
    expect(names(agent("mcp__otterflo__generate_image", "Generate an image", { input: { prompt: "x" } }))).toEqual(["Generating an image", "Generated an image"]);
    expect(many(otterflo("generate_image", "x"), 3)).toBe("Generated 3 images");
  });
});

describe("the web", () => {
  it("searches the web: WebSearch, web_search, the runner's websearch", () => {
    expect(names(sandbox("websearch", 'Search the web for "launch videos"'))).toEqual(['Searching the web for "launch videos"', 'Searched the web for "launch videos"']);
    expect(names(agent("WebSearch", "WebSearch", { input: { query: "launch videos" } }))).toEqual(['Searching the web for "launch videos"', 'Searched the web for "launch videos"']);
    expect(names(agent("web_search", "web_search", { input: { query: "launch videos" } }))[0]).toBe('Searching the web for "launch videos"');
    expect(many(sandbox("websearch", "x"), 3)).toBe("Searched the web 3 times");
  });

  it("reads a page by its site: WebFetch, fetch", () => {
    expect(names(sandbox("webfetch", "Fetch www.producthunt.com"))).toEqual(["Reading producthunt.com", "Read producthunt.com"]);
    expect(names(agent("WebFetch", "WebFetch", { input: { url: "https://www.producthunt.com/posts/acme" } }))).toEqual(["Reading producthunt.com", "Read producthunt.com"]);
    expect(many(sandbox("webfetch", "x"), 5)).toBe("Read 5 pages");
    expect(countedName({ name: "webfetch", server: "sandbox" }, 4, 10)).toBe("Reading page 4 of 10");
  });

  it("names Otterflo's own web_search and web_fetch as the agents' (contracts/web-tools.md)", () => {
    expect(names(otterflo("web_search", "Search the web", { input: { query: "acme spring launch" } }))).toEqual(['Searching the web for "acme spring launch"', 'Searched the web for "acme spring launch"']);
    expect(names(otterflo("web_fetch", "Read a web page", { input: { url: "https://www.acme.example/pricing" } }))).toEqual(["Reading acme.example", "Read acme.example"]);
    expect(names(agent("mcp__otterflo__web_fetch", "Read a web page", { input: { url: "https://news.acme.example/x" } }))).toEqual(["Reading news.acme.example", "Read news.acme.example"]);
    expect(many(otterflo("web_search", "x"), 2)).toBe("Searched the web twice");
    expect(many(otterflo("web_fetch", "x"), 4)).toBe("Read 4 pages");
  });

  it("names the built-in lookups from their catalog, with what they looked up (contracts/lookups.md)", () => {
    expect(names(otterflo("company_lookup", "Look up a company", { input: { company: "acme.example" } }))).toEqual(["Looking up a company: acme.example", "Looked up a company: acme.example"]);
    expect(names(otterflo("news_search", "Search the news", { input: { query: "acme launch" } }))).toEqual(['Searching the news for "acme launch"', 'Searched the news for "acme launch"']);
    expect(names(agent("mcp__otterflo__site_crawl", "Read a whole site", { input: { url: "https://www.acme.example/docs" } }))[1]).toBe("Read a whole site: acme.example");
    expect(names(otterflo("stock_quote", "Get stock quotes", { input: { symbols: ["ACME", "MSFT"] } }))[1]).toBe("Got stock quotes: ACME, MSFT");
    expect(names(otterflo("people_search", "Find people"))).toEqual(["Finding people", "Found people"]);
    expect(stepKind({ name: "flight_search", server: "otterflo" })).toBe("lookup");
    // Several lookups in a row, of any kind, are one line.
    expect(groupName([otterflo("company_lookup", "x"), otterflo("news_search", "y"), otterflo("people_search", "z")])).toBe("Ran 3 lookups");
  });
});

describe("code and GitHub", () => {
  it("runs a command: Bash, shell, exec_command", () => {
    expect(names(sandbox("shell", "Run npm test"))).toEqual(["Running the tests", "Ran the tests"]);
    expect(names(sandbox("shell", "Run npm test", { summary: "Exited with code 1" }))[1]).toBe("Ran the tests: exit code 1");
    // Claude Code describes its own commands.
    expect(names(agent("Bash", "Bash", { input: { command: "git status", description: "Show the working tree status" } }))).toEqual([
      "Show the working tree status",
      "Show the working tree status",
    ]);
    expect(names(agent("exec_command", "exec_command", { input: { command: ["bash", "-lc", "ls -la"] } }))).toEqual(["Running ls -la", "Ran ls -la"]);
    expect(many(sandbox("shell", "Run ls"), 3)).toBe("Ran 3 commands");
  });

  it("pushes to its branch, and opens pull requests", () => {
    expect(names(sandbox("git_push", "Push 3 commits", { input: { commits: 3 } }))).toEqual(["Pushing 3 commits to its branch", "Pushed 3 commits"]);
    expect(many(sandbox("git_push", "Push"), 2)).toBe("Pushed twice");
    expect(names(otterflo("open_pull_request", "Open pull request", { summary: "#12" }))).toEqual(["Opening a pull request", "Opened pull request #12"]);
    expect(many(otterflo("open_pull_request", "x"), 2)).toBe("Opened 2 pull requests");
  });
});

describe("apps and keys", () => {
  it("sends and searches an app's email, and uses a key", () => {
    const send = { tool: { name: "send", server: "gmail" }, title: "gmail: send", input: { to: ["a@acme.example", "b@acme.example", "c@acme.example"] } };
    expect(names(send)).toEqual(["Sending the email to 3 people", "Sent the email to 3 people"]);
    expect(many(send, 2)).toBe("Sent 2 emails");
    const search = { tool: { name: "search", server: "gmail" }, title: "gmail: search", input: { query: "invoice" } };
    expect(names(search)).toEqual(['Searching Gmail for "invoice"', 'Searched Gmail for "invoice"']);
    expect(many(search, 2)).toBe("Searched Gmail twice");
    expect(names(otterflo("use_secret", "Use STRIPE_SECRET_KEY in this chat?", { input: { name: "STRIPE_SECRET_KEY" } }))).toEqual([
      "Using STRIPE_SECRET_KEY",
      "Used STRIPE_SECRET_KEY",
    ]);
    expect(many(otterflo("use_secret", "x"), 2)).toBe("Used 2 keys");
  });

  it("changes what agents may do with an app, without a word of which one", () => {
    const step = otterflo("change_plugin_rules", "Change what agents may do", { input: { plugin: "Sam's LinkedIn", changes: [{ ability: "post", rule: "allowed" }] } });
    expect(names(step)).toEqual(["Changing what agents may do", "Changed what agents may do"]);
    expect(many(step, 2)).toBe("Changed what agents may do twice");
  });
});

describe("agents and plans", () => {
  it("starts subagents: Task, start_helpers", () => {
    expect(names(agent("Task", "Task", { input: { description: "Check the links" } }))).toEqual(["Starting a subagent to check the links", "Started a subagent to check the links"]);
    expect(names(otterflo("start_helpers", "x", { input: { count: 2, goal: "Check the links" } }))).toEqual(["Starting 2 subagents to check the links", "Started 2 subagents to check the links"]);
    expect(names(agent("Agent", "Agent"))).toEqual(["Starting a subagent", "Started a subagent"]);
    expect(many(agent("Task", "Task"), 3)).toBe("Started 3 subagents");
    expect(many(agent("Task", "Task"), 1)).toBe("Started 1 subagent");
  });

  it("knows the plan tools, which move the plan line instead of a row", () => {
    for (const tool of [
      { name: "TodoWrite", server: "agent" },
      { name: "update_plan", server: "agent" },
      { name: "todowrite", server: "opencode" },
    ]) {
      expect(isPlanTool(tool)).toBe(true);
    }
    expect(isPlanTool({ name: "read", server: "sandbox" })).toBe(false);
  });
});

describe("anything else", () => {
  it("keeps the agent's own title, past tense where it can, and groups by app", () => {
    const notion = { tool: { name: "fetch_page", server: "notion" }, title: "Fetch the roadmap page" };
    expect(names(notion)).toEqual(["Fetch the roadmap page", "Fetched the roadmap page"]);
    expect(many(notion, 3)).toBe("Used Notion 3 times");
  });

  it("never shows `server: tool` or an MCP tool's raw name", () => {
    expect(names({ tool: { name: "lookup_city", server: "acme-weather" }, title: "acme-weather: lookup_city" })).toEqual(["Lookup city", "Lookup city"]);
    expect(stepLine({ tool: { name: "mcp__acme__get_weather", server: "agent" }, title: "mcp__acme__get_weather" })).toBe("Get weather");
    expect(stepLine({ tool: { name: "frobnicate", server: "agent" }, title: "frobnicate" })).not.toContain(":");
  });

  it("reads MCP prefixes as the tool they stand for", () => {
    expect(stepKind({ name: "mcp__otterflo__get_task", server: "agent" })).toBe("get_task");
    // The server's name runs to its first `__`; the tool keeps any after it.
    expect(stepLine({ tool: { name: "mcp__acme_weather__get__today", server: "agent" }, title: "x" })).toBe(stepLine({ tool: { name: "get__today", server: "acme_weather" }, title: "x" }));
    // Not a prefix: no tool after it, or a server's name that starts with `_`.
    expect(stepKind({ name: "mcp__acme__", server: "agent" })).toBe(stepKind({ name: "mcp__acme__", server: "agent" }));
    expect(stepLine({ tool: { name: "mcp___x__y", server: "agent" }, title: "mcp___x__y" })).not.toBe("Y");
    // A long name of `__`s reads at once.
    const started = Date.now();
    stepLine({ tool: { name: `mcp__^${"__a".repeat(50_000)}`, server: "agent" }, title: "x" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(stepKind({ name: "otterflo_read_file", server: "opencode" })).toBe("read");
    expect(stepLine({ tool: { name: "mcp__otterflo__get_task", server: "agent" }, title: "x", input: { id: "MKT-2" } })).toBe("Opening MKT-2");
  });

  it("reads a runner's title of many spaces at once", () => {
    const started = Date.now();
    stepLine(otterflo("create_task", `Create task${"\t".repeat(50_000)}x`), "done");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("joins parts back into words", () => {
    expect(partsText(["Read ", { text: "brand.md", path: "/Marketing/brand.md" }])).toBe("Read brand.md");
  });
});

describe("memory and skills", () => {
  it("names recall by what it looked for, and remember by the fact", () => {
    expect(names(otterflo("recall", "recall", { input: { query: "launch day" } }))).toEqual(['Recalling what Otterflo knows about "launch day"', 'Recalled what Otterflo knows about "launch day"']);
    expect(names(otterflo("remember", "remember", { input: { text: "Launch day is December 29, 2026.", scope: "team" } }))).toEqual([
      'Remembering "Launch day is December 29, 2026"',
      'Remembered "Launch day is December 29, 2026"',
    ]);
    expect(many(otterflo("remember", "remember"), 2)).toBe("Remembered 2 things");
  });

  it("names use_skill as Claude Code's Skill, and the skill tools by the skill", () => {
    expect(names(otterflo("use_skill", "use_skill", { input: { skill: "launch-email" } }))).toEqual(["Using the launch-email skill", "Used the launch-email skill"]);
    expect(names(otterflo("list_skills", "list_skills"))).toEqual(["Looking through the skills", "Looked through the skills"]);
    expect(names(otterflo("save_skill", "save_skill", { input: { skill: "launch-email", reason: "added an alt-text check" } }))).toEqual(["Saving the launch-email skill", "Saved the launch-email skill"]);
    expect(names(otterflo("save_skill", "save_skill", { input: { title: "Launch email" } }))).toEqual(["Saving the Launch email skill", "Saved the Launch email skill"]);
    expect(names(otterflo("delete_skill", "delete_skill", { input: { skill: "launch-email" } }))).toEqual(["Deleting the launch-email skill", "Deleted the launch-email skill"]);
  });
});

describe("the built-in agent's sandbox", () => {
  // Its steps name their rule key on `sandbox` (contracts/builtin-agent.md, "Sandbox tools"), with its own titles.
  it("names its code by what it does: running code, reading, editing and searching files", () => {
    expect(names(sandbox("shell", "Run python3 chart.py", { input: { command: "python3 chart.py" } }))).toEqual(["Running code", "Ran code"]);
    expect(names(sandbox("shell", "Run node build.mjs", { input: { command: "node build.mjs" } }))).toEqual(["Running code", "Ran code"]);
    expect(names(sandbox("shell", "Run ls -la", { input: { command: "ls -la" } }))).toEqual(["Running ls -la", "Ran ls -la"]);
    expect(names(sandbox("read", "Read sales.csv", { input: { path: "/workspace/Sales/sales.csv" } }))).toEqual(["Reading sales.csv", "Read sales.csv"]);
    expect(names(sandbox("edit", "Edit notes.md", { input: { path: "notes.md" } }))).toEqual(["Editing notes.md", "Edited notes.md"]);
    expect(names(sandbox("grep", 'Search files for "total"', { input: { pattern: "total" } }))).toEqual(['Searching files for "total"', 'Searched files for "total"']);
  });

  it("names a background command's steps by its own titles", () => {
    expect(names(sandbox("shell", "Running in background: npm run dev", { input: { command: "npm run dev", background: "true" } }))).toEqual([
      "Running in background: npm run dev",
      "Started in the background: npm run dev",
    ]);
    expect(names(sandbox("shell", "Checking npm run dev", { input: { commandId: "cmd_1" } }))).toEqual(["Checking npm run dev", "Checked npm run dev"]);
    expect(names(sandbox("shell", "Stopping npm run dev", { input: { commandId: "cmd_1" } }))).toEqual(["Stopping npm run dev", "Stopped npm run dev"]);
  });

  it("names a code mode script, and its checklist as a plan tool with no row", () => {
    expect(names(agent("codemode", "Run a script"))).toEqual(["Running a script", "Ran a script"]);
    expect(many(agent("codemode", "Run a script"), 2)).toBe("Ran 2 scripts");
    expect(isPlanTool({ name: "update_checklist", server: "agent" })).toBe(true);
  });
});

describe("agents' own tools, by every name the runner and the Mac app read them by (tools.json)", () => {
  it("names each by what its sandbox tool does", () => {
    // What a step of each sandbox tool is called by; an edit by its name, a move or a delete by theirs.
    const kinds: Record<string, string[]> = {
      shell: ["shell"],
      edit: ["edit", "move", "delete"],
      write: ["write"],
      patch: ["edit"],
      read: ["read"],
      glob: ["list"],
      grep: ["grep"],
      webfetch: ["webfetch"],
      websearch: ["websearch"],
      skill: ["skill"],
    };
    const names: Record<string, string> = tools.sandbox.toolNames;
    for (const [name, tool] of Object.entries(names)) expect(kinds[tool], `${name} is ${tool}`).toContain(stepKind({ name, server: "sandbox" }));
    for (const tool of Object.keys(kinds)) expect(kinds[tool], tool).toContain(stepKind({ name: tool, server: "sandbox" }));
  });
});
