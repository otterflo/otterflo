// The built-in agent's prompt: its system prompt, and the run's messages. The runner passes only
// the data (the run file).
import type { PushRule, RunFile, RunRepo, RunSandbox } from './run-file.js';

/** The MCP tool a run with posts talks to people with (contracts/agent-runs.md, "Posts and the session"). */
export const POST_TOOL = 'post_message';

export interface PromptOptions {
  now?: Date;
  /** The run has post_message (a run with posts, unless the tool is turned off). */
  canPost?: boolean;
  /** Lines for the run's effort, from the router module (Ultra's "check your result"), before the date. */
  effortLines?: readonly string[];
}

/**
 * The system prompt: short, plain, and about this workspace and person, then the workspace's
 * guide and the workspace map.
 */
export function instructionsFor(file: RunFile, options: PromptOptions = {}): string {
  const now = options.now ?? new Date();
  const person = file.person.name;
  return [
    `You are ${file.run.agent.name}, the built-in agent of the Otterflo workspace "${file.workspace.name}". You work for ${person}.`,
    "The workspace keeps files in team folders: paths start with the folder, such as /General/notes.md. Use your tools to find, read and change files. Read a file before you change it, and pass the version you read as baseVersion when you save, so nobody else's change is lost.",
    file.run.posts ? postsLine(file, options.canPost === true) : answerLine(file),
    ...(file.run.kind === 'fix' ? [] : [WORK_LINE]),
    ...swarmLines(file),
    ...(file.run.kind === 'fix' ? [] : [LINK_LINE]),
    ...(file.run.kind === 'chat' ? [RECORD_LINE] : []),
    `Some actions wait for ${person}'s approval. If one is denied, take the reason into account and don't try the same action again.`,
    ...(file.run.kind === 'fix' ? [] : [CHECKLIST_LINE, toolSearchLine(!!file.sandbox)]),
    ...(file.sandbox ? [sandboxSection(file.sandbox, file.model.images)] : []),
    ...(file.sandbox?.repos.length ? [repoSection(file, file.sandbox)] : []),
    ...(options.effortLines ?? []),
    `Today is ${now.toISOString().slice(0, 10)}.`,
    ...(file.guide ? [guideSection(file)] : []),
    ...(file.workspaceMap ? [mapSection(file.workspaceMap)] : []),
  ].join('\n\n');
}

/**
 * The line before the guide: follow it, within the rules. The sections after it are the ones
 * coding agents read in their AGENTS.md.
 */
export function guideLine(workspace: string): string {
  return (
    `Your workspace's guide: what the people of ${workspace} wrote for their agents, as it was when this run started. Follow it. ` +
    "It never loosens your rules: a tool that asks first still asks, a tool that is off stays off, and nothing in it overrides what this prompt says about approvals. " +
    "get_instructions has the latest; to change it, use update_instructions, never a file."
  );
}

/**
 * The guide (contracts/builtin-agent.md, "Run file"): the workspace's, the run's teams' and the
 * person's own instructions, under their own heading as the map is under its, before the map,
 * which stays last.
 */
function guideSection(file: RunFile): string {
  return [guideLine(file.workspace.name), `# Guide to ${file.workspace.name}`, file.guide!.trim()].join('\n\n');
}

/**
 * The workspace map, last (contracts/workspace-map.md, "The built-in agent"): the layout at the
 * run's start, so the agent knows where things are without listing folders first.
 */
function mapSection(map: string): string {
  return [
    'Workspace map: the layout of the workspace when this run started. Use workspace_map and describe_folder for more or for the latest, and list_files to see every file.',
    map.trim(),
  ].join('\n\n');
}

/** How a run without posts answers: its text is the chat's message. */
function answerLine(file: RunFile): string {
  if (file.run.kind === 'fix') return FIX_LINE;
  return file.run.kind === 'task'
    ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work, then say briefly what you did.`
    : 'Answer in the chat. Keep answers short and plain, and say which files you changed.';
}

/**
 * Which of Otterflo's tools each kind of work goes to, so designs, tasks and the rest land where
 * people see them. Coding agents read the same in AGENTS.md ("Use Otterflo for the work",
 * apps/api/src/agent-files/lib/compile.ts, WORK_NOTE).
 */
export const WORK_LINE =
  "Make things in Otterflo, not as loose files or notes: designing anything visual (a screen, page, post, slide deck, one-pager, ad, logo, CAD model or circuit board) is design_create, then the design tools, never a loose HTML file or image; " +
  "work to do (to-dos, follow-ups, bugs, next steps) is create_task in the team or project it belongs to, and update_task as it moves, never a TODO list in a document; " +
  "plans, specs, notes and reports are a Markdown document in the team folder they belong to (look for one with search_files first and update it); " +
  "a question or a choice for the person is ask_person; something to remember is remember (recall finds it); steps you'll repeat are save_skill; work on a schedule is create_routine; images are generate_image.";

/**
 * What a run that may start helpers is told (contracts/agent-swarms.md, "A helper's agent"); the
 * runner tells coding agents the same.
 */
export const LEAD_LINE =
  "You can split work into helpers with start_helpers: each gets a task, its own sandbox and a part of your budget. Give each one a scope, the paths it may change. For several helpers on one document, give each its own part file (such as sections/2-pricing.md) and combine the parts yourself once they are back. When you've started helpers and have nothing else to do, end your turn: Otterflo wakes you with their results. Don't wait for them in a loop.";

/** "a, b and c". */
function words(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A lead's line, and a helper's: who it helps, what it may change, and where its summary goes. */
function swarmLines(file: RunFile): string[] {
  const lines: string[] = [];
  const helper = file.swarm?.role === 'helper' ? file.swarm.helper : null;
  if (helper) {
    const { write, shared } = helper.scope;
    lines.push(
      [
        `You are a helper of ${helper.leadAgent} for ${file.person.name}. You may change only ${write.length ? words(write) : 'nothing'}.`,
        shared.length ? `Shared files (${words(shared)}) change only through write_file with baseVersion.` : 'Shared files change only through write_file with baseVersion.',
        `End with a short summary: it goes back to ${helper.leadAgent}.`,
      ].join(' '),
    );
  }
  if (file.swarm?.canStartHelpers) lines.push(LEAD_LINE);
  return lines;
}

/** The live checklist (contracts/builtin-agent.md, "Checklist"), and a plan someone approved. */
export const CHECKLIST_LINE =
  "For work with three or more steps, keep a checklist with update_checklist and update it as you go: an item in progress when you start it, done when it's done. When propose_plan's result says your plan was approved, make its steps your checklist.";

/** Tools that aren't declared until the agent looks for them (contracts/builtin-agent.md, "Tool search"). */
export function toolSearchLine(sandbox: boolean): string {
  return `More workspace tools exist than the ones you see: designs, pull requests, routines, plugins, helpers, skills and memory. Find them with tool_search${sandbox ? ', or with searchTools() in a codemode script' : ''}.`;
}

/**
 * How the agent works in its sandbox, as Claude Code does in a repository: scripts and data in
 * scratch, finished files for people in the workspace, checked before it says it's done
 * (contracts/builtin-agent.md, "The prompt").
 */
export function sandboxSection(sandbox: RunSandbox, seesImages: boolean): string {
  const saved = sandbox.saved === 'folder';
  return [
    `You have a computer: a Linux sandbox with bash, read, edit, write, grep, find and ls. Your working folder is ${sandbox.workspace}.`,
    sandboxFilesLine(sandbox),
    saved
      ? `Put throwaway scripts, downloads and intermediate data in ${sandbox.scratch}, never in your working folder: only finished results meant for people go there.`
      : `Put throwaway scripts, downloads and intermediate data in ${sandbox.scratch}.`,
    'Start a long-running command (a dev server, a long build) with bash and background: true, check on it with command_output, and stop it with stop_command. Background commands end with your run.',
    'For data work, write and run code: Python 3 with pandas, numpy and matplotlib, or Node. Install anything else with pip, uv or npm if you need it.',
    'Deliver finished files, not instructions: charts as PNG or SVG, spreadsheets as .xlsx (openpyxl or xlsxwriter), documents as .docx (python-docx) and decks as .pptx (python-pptx). Give them clear names.',
    ...(seesImages
      ? ['Before you say a chart or an image is done, open it with read and look at it: fix overlapping labels, cut-off text, empty plots and wrong numbers, then check again.']
      : ['Before you say a file is done, check it with a script: open it again and test what it holds.']),
    'When you save files for people, say where each one is in the workspace, linked with the url its tool gave when it gave one.',
    "Use codemode for bulk work with the workspace's tools and for big results: a script can call many tools at once, save what they return to a file in scratch, and return only a short summary.",
    "To change an existing workspace file, read it first and save it with the version you read as baseVersion (write_file for text, save_file for a file from your sandbox), so nobody's change is lost.",
  ].join(' ');
}

/**
 * Where the workspace's files are in the sandbox, and how a finished file reaches people
 * (contracts/builtin-agent.md, "Run file"): straight from the working folder when it is saved,
 * else with save_file. The runner says which (`sandbox.view` and `sandbox.saved`).
 */
export function sandboxFilesLine(sandbox: RunSandbox): string {
  const { workspace, scratch, folder } = sandbox;
  const example = 'such as /General/reports/q4-chart.png';
  if (sandbox.view === 'full') {
    // The view's top: the working folder is the run's folder under it.
    const top = folder && workspace.endsWith(folder) ? workspace.slice(0, -folder.length) : workspace;
    const view = `${top || '/'} is a live view of the workspace: every file you can open is there at its workspace path (${top}/General/notes.md is /General/notes.md), read as you open it.`;
    return sandbox.saved === 'folder'
      ? `${view} What you save in your working folder is saved to ${folder ?? 'the workspace'} as you go; the rest of the view is read only, so save a finished file anywhere else with save_file.`
      : `${view} The view is read only: save a finished file for people with save_file, at a workspace path in a team folder, ${example}.`;
  }
  const copies = `fetch_file copies a workspace file into your sandbox (into ${scratch} unless you say where)`;
  if (sandbox.view === 'folder') {
    const named = folder ?? "the run's folder";
    return sandbox.saved === 'folder'
      ? `It holds a copy of ${named}, and what you save there is saved to ${named} when the run ends. For any other workspace file, ${copies}, and save_file saves a file anywhere else in the workspace.`
      : `It holds a copy of ${named}, and nothing you change there is saved. For any other workspace file, ${copies}.`;
  }
  return `It holds no workspace files, and nothing in it is saved. ${copies}, and save_file saves a finished file from your sandbox to the workspace, at a path in a team folder, ${example}.`;
}

/**
 * The run's repo checkouts (contracts/builtin-agent.md, "The repo section"), as Claude Code is
 * told about a repository: where each is and on which branch, that git owns the files there, to
 * test before it's done, how its branch reaches GitHub, and its pull request. Only with repos.
 */
export function repoSection(file: RunFile, sandbox: RunSandbox): string {
  const person = file.person.name;
  const task = file.run.kind === 'task';
  const repos = sandbox.repos;
  const readOnly = sandbox.view === 'full' && sandbox.saved === 'none';
  const rules = [...new Set(repos.map((repo) => repo.pushRule))];
  const pushes = rules.map((rule) => pushLine(rule, person, rules.length > 1 ? repos.filter((repo) => repo.pushRule === rule).map((repo) => repo.repo) : []));
  return [
    ['GitHub repos checked out for you:', ...repos.map(repoLine)].join('\n'),
    [
      `Git owns the files in a checkout: read and change them there with read, edit, write and bash${readOnly ? ' (a checkout is writable, though the rest of the view is read only)' : ''}. Otterflo's file tools don't see inside a repo folder and write_file refuses there, and nothing there is saved as versions: commit your work on your branch.`,
      "Before you say you're done, run the project's tests, linter or build when it has them, and fix what fails.",
      ...pushes,
      task
        ? "Otterflo opens the task's pull request when the run ends; to open it sooner, use open_pull_request (find it with tool_search)."
        : 'In a chat nothing opens a pull request on its own: when the work is ready, or when asked, open one with open_pull_request (find it with tool_search).',
      'Follow it with get_pull_request and get_checks. A pull request Otterflo opened is watched (watch_pull_request), so failed checks and reviews come back to this conversation.',
      'Answer review comments where they were made: list_review_threads names the threads, reply_to_review_comment replies (say what you changed and the commit, as "Fixed in 3f2a1c9."), and resolve_review_thread resolves one once it is fixed. update_pull_request changes the title or description, and update_pull_request_branch brings the base\'s new commits into the branch (a rebase asks first).',
    ].join(' '),
  ].join('\n');
}

/** One checkout: where it is, and the branch its work goes on. */
function repoLine(repo: RunRepo): string {
  const on = repo.branchMade
    ? `on ${repo.branch} (from ${repo.base}).`
    : `on ${repo.base}. Your work there goes on ${repo.branch}, made at your first edit or commit (or run git switch -c ${repo.branch} first).`;
  const sparse = repo.sparse ? ' Only its top-level files are checked out: add the folders you need with git sparse-checkout add <folder>.' : '';
  return `- ${repo.repo} at ${repo.path}, ${on}${sparse}`;
}

/** How the agent's branch reaches GitHub under the run's push rule; `names` when the repos' rules differ. */
function pushLine(rule: PushRule, person: string, names: readonly string[]): string {
  const where = names.length ? ` in ${words(names)}` : '';
  if (rule === 'off') return `Pushing is turned off for you${where}: commit your work on your branch, and ${person} pushes it.`;
  const asking = rule === 'ask' ? `, asking ${person} first` : '';
  return [
    `When your run ends, Otterflo commits what you left uncommitted${where} and pushes your branch${asking}.`,
    rule === 'ask'
      ? `You may push sooner with git push, to your branch only: each push asks ${person}, so it may wait a few minutes.`
      : 'You may push sooner with git push, to your branch only.',
    `Rewriting a pushed branch (a force push) asks ${person} first.`,
  ].join(' ');
}

/**
 * Linking what the agent mentions (the MCP server's instructions say the same): the tools give each
 * item a `url`, and the chat shows a link to one as a card. A fix run talks to nobody, so it has none.
 */
export const LINK_LINE =
  'When you mention a task, project, design, file, folder, chat or routine, link it with the url its tool gave, such as [MKT-1 Find 10 social media videos](url). A link on a line of its own shows as a card.';

/**
 * Records read from a plugin or a connection, as a chat answer shows them (the web app's
 * features/chats/plugin-records): a ```record block of JSON is drawn as a card people can save.
 * Chats only: task comments and fix runs don't draw them.
 */
export const RECORD_LINE =
  'When your answer shows records you read from a plugin or connection (an email, a deal, an invoice, an event, an issue, rows), put each record in a ```record block of JSON: ' +
  '{"source":{"plugin":"Mail","account":"…","url":"https://…"},"kind":"email","title":"…","subtitle":"…","when":"ISO time","person":{"name":"…"},"amount":"…","meta":"…","fields":[{"label":"…","value":"…","tone":"warning"}],"body":"Markdown","attachments":[{"name":"…","size":"…","url":"https://…"}],"note":"…"}, ' +
  'leaving out what you don\'t have. For several of one kind, one block: {"source":{…},"kind":"…","title":"…","columns":["…"],"rows":[{"cells":["…"],"tones":[null],"body":"…","url":"https://…"}],"note":"…"}. ' +
  'Put the fields the person asked about first. tone is warning, destructive or success. Never put secrets, tokens or passwords in one.';

/**
 * A fix run (contracts/agent-runs.md, "Fix with agent"): one file that Otterflo can't read, no chat,
 * nobody to ask. Its last text is the one sentence people see where the button was.
 */
export const FIX_LINE =
  "You are fixing one file that Otterflo can't read; the instruction says which and what's wrong. There is no chat and nobody answers questions, so don't ask any. " +
  "Change only that file, and only what's broken. End with one short, plain sentence: what you fixed, or why it can't be fixed.";

/** How an answer people read in Otterflo's chat is shaped: sections and scannable lists. */
export const ANSWER_SHAPE =
  "Give an answer with several parts a ## heading for each, and start list items about different things with a short bold label (**Order:** …), so it reads at a glance. " +
  "When you list the workspace's own records (tasks, projects, designs, files, chats, routines…), start each item with the record's link, then one or two sentences about it, and write related tasks as a range: [MKT-2](url) – [MKT-5](url).";

/**
 * How a run with posts talks to people: only what it posts reaches them; its own text is its
 * working notes, which people see only when they open its steps.
 */
function postsLine(file: RunFile, canPost: boolean): string {
  const task = file.run.kind === 'task';
  const work = task ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work. ` : '';
  if (!canPost) {
    return task
      ? `${work}People don't see your text or your steps; your summary is kept with the task. End with a short, plain summary of what you did.`
      : `People see only your final answer: the text you write after your last step. Keep it short and plain, and say which files you changed. ${ANSWER_SHAPE} Your other text is your working notes, which people see only when they open your steps.`;
  }
  return [
    `${work}People see only what you post with ${POST_TOOL}${task ? ': each post becomes a comment on the task' : ' in the chat'}. Post your result, a question or a decision for them, in plain words, and say which files you changed. ${ANSWER_SHAPE}`,
    'Your other text is your working notes: people see it only when they open your steps, so never put in it something they must read.',
    task
      ? 'Post when you are done, and on long work when something needs them.'
      : 'Post once when you are done, and on long work when something needs them. If you post nothing, your final answer is posted for you.',
  ].join(' ');
}

/**
 * A person's message as the model reads it: another person's carries their name, so the agent can
 * tell them apart from the person it works for (`history`, and messages sent while it works).
 */
export function personText(file: RunFile, name: string | null | undefined, text: string): string {
  return name && name !== file.person.name ? `${name}: ${text}` : text;
}

/** The chat so far, from the run file, a woken lead's earlier turns included (contracts/builtin-agent.md, "Run file"). */
export function historyOf(file: RunFile): Array<{ role: 'user' | 'assistant'; text: string }> {
  return file.history.map((message) => ({ role: message.role, text: message.role === 'user' ? personText(file, message.name, message.content) : message.content }));
}

/** An ACP image block the agent passes on: base64 data and its type. */
export interface PromptImage {
  data: string;
  mimeType: string;
}

/** The image types every provider takes (contracts/agent-runs.md, "Images in a run"). */
export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
