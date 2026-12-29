import { Logger } from '@nestjs/common';
import { McpServer, type McpServerOptions, type RegisteredTool, type ServerContext } from '@modelcontextprotocol/server';
import type { CallToolResult, InputRequiredResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { type RoutineToolset, registerRoutineTools } from '../../routines/lib/routine-tools.js';
import { type PostToolset, registerPostTools } from '../../chats/lib/post-tools.js';
import { type ChatToolset, registerChatTools } from '../../chats/lib/chat-tools.js';
import { type CommentToolset, registerCommentTools } from '../../comments/lib/comment-tools.js';
import { registerDesignTools } from '../../design/lib/design-tools.js';
import type { DesignToolContext } from '../../design/lib/design-toolset.js';
import { type DesignDataToolset, registerDesignDataTools } from '../../design-data/lib/design-data-tools.js';
import { type DesignScreenshotToolset, registerScreenshotTool } from '../../design-export/lib/screenshot-tool.js';
import { AppError } from '../../common/lib/errors.js';
import { type DocumentToolset, registerDocumentTools } from '../../documents/lib/document-tools.js';
import { registerSearchTools, type SearchToolset } from '../../search/lib/mcp-tools.js';
import { registerSourceTools, type SourceToolset } from '../../sources/lib/source-tools.js';
import { type PluginRuleToolset, registerPluginRuleTool } from '../../plugins/lib/plugin-rule-tool.js';
import { registerPluginTools } from '../../plugins/lib/plugin-tools.js';
import type { PluginToolset } from '../../plugins/services/plugin-calls.service.js';
import { readDesignPath } from '../../tasks/lib/design-path.js';
import { isIsoDate } from '../../tasks/lib/fields.js';
import { TASK_ID_PATTERN, TASK_PRIORITIES, TASK_STATUSES } from '../../tasks/lib/task-file.js';
import { registerWorkspaceMapTools, type WorkspaceMapToolset } from '../../workspace-map/lib/mcp-tools.js';
import { type InstructionToolset, registerInstructionTools } from '../../instructions/lib/instruction-tools.js';
import { type MemoryToolset, registerMemoryTools } from '../../memory/lib/memory-tools.js';
import { type GithubToolset, registerGithubTools } from '../../github/lib/mcp-tools.js';
import { type HelperToolset, registerHelperTools } from '../../swarms/lib/helper-tools.js';
import { type DecisionToolset, registerDecisionTools } from '../../decision-cards/lib/decision-tools.js';
import { registerSkillTools, type SkillToolset } from '../../skills/lib/skill-tools.js';
import { type PlanToolset, registerPlanTools } from '../../plans/lib/plan-tools.js';
import { registerWebTools, type WebToolset } from '../../web-tools/lib/web-tools.js';
import type { LookupEntry } from '@otterflo/lookups';
import { type LookupToolset, registerLookupTools } from '../../lookups/lib/lookup-tools.js';
import { registerImageTools } from '../../images/lib/image-tools.js';
import type { ImageToolset } from '../../images/lib/image-toolset.js';
import { ToolError } from './paths.js';
import { CHECK_APPROVAL_TOOL } from './protocol.js';
import type { TaskToolset } from './run-scope.js';
import { base64Content, decodeBase64, MAX_BASE64_CHARS, transfers, writeContentProblem } from './file-bytes.js';
import { applyGate, type ToolGate } from './tool-gate.js';
import type { WorkspaceFiles } from './workspace-files.js';

const logger = new Logger('McpTools');

/**
 * How agents point people at what they found: the tools give each task, file, folder, design,
 * project, chat and routine a `url`, and Otterflo's chat shows a link to one as a card.
 */
export const LINK_ITEMS =
  'When you mention a task, project, design, file, folder, chat or routine to a person, link it with the url its tool gave, ' +
  'such as [MKT-1 Find 10 social media videos](url). A link on a line of its own shows as a card.';

export const MCP_INSTRUCTIONS = [
  'Files in an Otterflo workspace, shared by a team and its agents.',
  'Paths start with a team folder: /General/notes.md. Use list_files with path "/" to see the team folders.',
  'Every save adds a version. Pass the version you read as baseVersion to write_file, so you never overwrite',
  "someone else's change; list_versions and restore_version go back in time. Your changes are recorded as yours,",
  'on behalf of the person whose API key you use.',
  'Tasks are Markdown files in tasks/ folders, with IDs such as MKT-12: use list_tasks, get_task, create_task,',
  'update_task and next_task to work with them.',
  'search finds files, tasks and chats by their words; grep_files runs a regular expression over the text of files.',
  'workspace_map shows the layout of the folders you can open; describe_folder tells one folder in full.',
  'Data sources are read-only databases: list_sources, describe_source, then query_source with one SELECT; masked columns come back masked.',
  "Plugins are the accounts your person connected (email, chat, social, ads, analytics, commerce): list_plugins, find_plugin_apis, describe_plugin_api, then run_plugin_api (name the account with plugin, by the name list_plugins gives it); reads, drafts and organizing run, and other changes (sending, posting, deleting) ask your person first.",
  'Routines start runs by themselves on a schedule, a change or a webhook, acting for their owner: list_routines, create_routine, update_routine.',
  'People comment on designs and files: list_comments, add_comment, reply_comment and resolve_comment.',
  'A folder with design.json is a design: HTML artboards in artboards/ and index.html showing them all. design_get_info first (artboards and the brand kit), then design_write_html one visual group at a time, styled with the --brand-* variables.',
  'Office files and PDFs: read_document reads .pdf, .docx, .xlsx, .pptx and .csv files; convert_document saves a Markdown, HTML, CSV or JSON file as .docx, .pdf, .xlsx or .pptx.',
  'Memory: recall searches what Otterflo remembers and past work; remember saves a lasting fact. Never edit a MEMORY.md file.',
  'When web_search and web_fetch are listed, they look things up on the public web: search first, then read the pages that matter.',
  "Built-in lookups (company_lookup, news_search and the others listed) answer from the public web and data sources for a small price each; prefer a connected plugin when the person's own account has the answer.",
  LINK_ITEMS,
].join(' ');

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

/** Runs a tool. Problems the agent can fix come back as tool errors, not protocol errors. */
async function run(open: () => Promise<WorkspaceFiles>, call: (files: WorkspaceFiles) => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await call(await open());
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) {
      // A scope's refusal says its code too (contracts/agent-swarms.md, "Errors").
      const code = error instanceof ToolError ? error.code : undefined;
      return { isError: true, content: [{ type: 'text', text: error.message }], ...(code ? { _meta: { otterflo: { error: code } } } : {}) };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const path = z.string().min(1).max(4096).describe('Workspace path, for example /General/notes.md');
const version = z.number().int().min(1);

/**
 * The Otterflo MCP server for one request. `open` mints a fresh storage token (with the agent
 * in `act`) and returns the workspace's files as that person and agent. `tasks` gives the task
 * tools for the same person and agent. `gate` applies an agent run's rules (src/mcp/lib/tool-gate.ts).
 */
export function createMcpServer(
  open: () => Promise<WorkspaceFiles>,
  tasks?: () => TaskToolset,
  gate?: ToolGate,
  search?: () => SearchToolset,
  sources?: () => SourceToolset,
  routines?: () => RoutineToolset,
  posts?: () => PostToolset,
  comments?: () => CommentToolset,
  designTools?: () => Promise<DesignToolContext>,
  designData?: () => DesignDataToolset,
  designScreenshot?: () => DesignScreenshotToolset,
  workspaceMap?: () => WorkspaceMapToolset,
  documents?: () => DocumentToolset,
  plugins?: () => PluginToolset,
  instructions?: () => InstructionToolset,
  github?: () => GithubToolset,
  /** A local session's check_approval and the server's `requestState` check (contracts/agents-anywhere.md, "Waiting"). */
  local?: { checkApproval: CheckApproval; requestState: McpServerOptions['requestState'] },
  /** The chat tools: for an API key or a sign-in only, never a run token (contracts/product-api.md, "Pin, archive and delete"). */
  chats?: () => ChatToolset,
  /** The helper tools, for a run that may lead or a local session, while helpers are on (contracts/agent-swarms.md, "The MCP tools"). */
  helpers?: HelperToolset,
  /** ask_person, ask_to_merge and close_card, for runs (contracts/agent-swarms.md, "Asking the person: decision cards"). */
  decisions?: () => DecisionToolset,
  /** remember and recall, while memory is on (contracts/memory.md, "MCP tools"). */
  memory?: () => MemoryToolset,
  /** list_skills and use_skill, and save_skill and delete_skill when agents may change skills (contracts/skills.md). */
  skills?: { toolset: () => SkillToolset; saves: boolean },
  /** propose_plan, for runs (contracts/agent-runs.md, "Plan first"). */
  plans?: () => PlanToolset,
  /** web_search and web_fetch, while the server has a web service (contracts/web-tools.md). */
  web?: () => WebToolset,
  /** generate_image, while the workspace can use an image model (contracts/model-routing.md, "Images"). */
  images?: () => Promise<ImageToolset>,
  /**
   * The built-in lookups this caller has (contracts/lookups.md, "MCP tools"): each a tool of its
   * own, and the instructions' lines for the ones turned off or answered by a plugin.
   */
  lookups?: { toolset: () => LookupToolset; listed: readonly LookupEntry[]; instructions: readonly string[] },
  /** change_plugin_rules, for a run its person started in a chat, signed in (contracts/plugins.md, "Asked for in a chat"). */
  pluginRules?: PluginRuleToolset,
): McpServer {
  const serverInstructions = lookups?.instructions.length ? [MCP_INSTRUCTIONS, ...lookups.instructions].join(' ') : MCP_INSTRUCTIONS;
  const server = new McpServer(
    { name: 'otterflo', title: 'Otterflo', version: '0.0.1' },
    { capabilities: { tools: {} }, instructions: serverInstructions, ...(local ? { requestState: local.requestState } : {}) },
  );
  const tools: Record<string, RegisteredTool> = {};

  tools.list_files = server.registerTool(
    'list_files',
    {
      title: 'List files',
      description: 'Folders and files under a path, with size, version and when and by whom each was last changed.',
      inputSchema: {
        path: path.optional().describe('Folder to list. Defaults to "/", the team folders.'),
        depth: z.number().int().min(1).max(5).optional().describe('Levels below the path to include, 1–5. Default 2.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => run(open, async (files) => ({ content: [json(await files.listFiles(args))] })),
  );

  tools.read_file = server.registerTool(
    'read_file',
    {
      title: 'Read a file',
      description:
        'The text of a file (UTF-8), the latest version or an earlier one. An image (PNG, JPEG, GIF or WebP, up to 5 MiB) ' +
        'comes back as an image when your model can see images. Other binary and very large files return their details only. ' +
        'With as: "base64", any file up to 25 MB comes back whole as contentBase64, with its size and mediaType: for a program to use, not to read.',
      inputSchema: {
        path,
        version: version.optional().describe('An earlier version to read. Defaults to the latest.'),
        as: z.enum(['base64']).optional().describe('"base64": the whole file as contentBase64, any kind, up to 25 MB.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      run(open, async (files) => {
        // The whole file, for a program (contracts/agent-runs.md, "Files as base64"), a few at a time.
        if (args.as === 'base64') {
          const input = { path: args.path, ...(args.version !== undefined ? { version: args.version } : {}) };
          return transfers.run(files.transferKey, async () => ({ content: [json(await files.readBase64(input))] }));
        }
        const { meta, text, note, image } = await files.readFile(args);
        return {
          content: [
            json(note ? { ...meta, note } : meta),
            ...(text !== null ? [{ type: 'text' as const, text }] : []),
            // An image's own content block (contracts/agent-runs.md, "Images in a run").
            ...(image ? [{ type: 'image' as const, data: image.data, mimeType: image.mimeType }] : []),
          ],
        };
      }),
  );

  tools.write_file = server.registerTool(
    'write_file',
    {
      title: 'Write a file',
      description:
        'Creates a file (and missing folders) or saves new content as a new version. Pass baseVersion, the version you ' +
        'read: if someone saved after it, nothing is written and the error names the current version. ' +
        'Send text as content, or a binary file (an image, .xlsx, .docx, .pptx, .pdf) as contentBase64, up to 25 MB: one of the two. ' +
        'After writing a task file (a .md file in a tasks/ folder), the answer has taskProblem when it ' +
        "doesn't read as a task: fix the file and write it again.",
      inputSchema: {
        path,
        content: z.string().max(10_000_000).optional().describe('The whole new content, as UTF-8 text.'),
        contentBase64: z.string().max(MAX_BASE64_CHARS).optional().describe('Or the whole new content as base64, for a binary file, up to 25 MB decoded.'),
        baseVersion: version.optional().describe('The version you based the change on. Omit to create a file, or to overwrite the latest version.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      run(open, async (files) => {
        const problem = writeContentProblem(args);
        if (problem) throw new ToolError(problem);
        if (typeof args.contentBase64 !== 'string') return { content: [json(await files.writeFile({ ...args, content: args.content! }))] };
        // A file as base64 (contracts/agent-runs.md, "Files as base64"), a few at a time: text as
        // text is written, other bytes with their own type.
        const { contentBase64, ...rest } = args;
        return transfers.run(files.transferKey, async () => {
          const bytes = decodeBase64(contentBase64);
          return { content: [json(await files.writeFile({ ...rest, ...base64Content(args.path, bytes) }))] };
        });
      }),
  );

  tools.search_files = server.registerTool(
    'search_files',
    {
      title: 'Search files',
      description: 'Files and folders whose name contains the query (case-insensitive).',
      inputSchema: { query: z.string().min(1).max(200) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => run(open, async (files) => ({ content: [json(await files.searchFiles(args))] })),
  );

  tools.list_versions = server.registerTool(
    'list_versions',
    {
      title: 'List versions',
      description: "A file's versions, newest first, with who made each and when.",
      inputSchema: { path },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => run(open, async (files) => ({ content: [json(await files.listVersions(args))] })),
  );

  tools.restore_version = server.registerTool(
    'restore_version',
    {
      title: 'Restore a version',
      description:
        'Puts a file back to an earlier version. History is kept: the restored content becomes a new version. ' +
        "For a task file, the answer has taskProblem when that version doesn't read as a task.",
      inputSchema: { path, version: version.describe('The version to go back to.') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => run(open, async (files) => ({ content: [json(await files.restoreVersion(args))] })),
  );

  // search and grep_files (contracts/search.md): listed always, like the file tools.
  registerSearchTools(server, tools, search);
  // workspace_map and describe_folder (contracts/workspace-map.md): listed always, like search.
  registerWorkspaceMapTools(server, tools, workspaceMap);
  if (tasks) registerTaskTools(server, tasks, tools);
  // list_sources, describe_source and query_source (contracts/data-sources.md).
  if (sources) registerSourceTools(server, sources, tools);
  // list_routines, create_routine and update_routine (contracts/routines.md).
  if (routines) registerRoutineTools(server, routines, tools);
  // list_chats, read_chat, update_chat and delete_chat, for keys and sign-ins (contracts/product-api.md, "Pin, archive and delete").
  if (chats) registerChatTools(server, chats, tools);
  // post_message, for run tokens of runs with posts only (contracts/agent-runs.md, "Posts and the session").
  registerPostTools(server, tools, posts);
  // list_comments, add_comment, reply_comment and resolve_comment (contracts/design.md, "Comments").
  if (comments) registerCommentTools(server, comments, tools);
  // The design tools (contracts/design.md, "Agents: the design tools").
  if (designTools) registerDesignTools(server, designTools, tools);
  // design_screenshot, design_bind_data and design_unbind (contracts/design.md, "Screenshots and export", "Live data").
  if (designScreenshot) registerScreenshotTool(server, designScreenshot, tools);
  if (designData) registerDesignDataTools(server, designData, tools);
  // read_document and convert_document (contracts/documents.md).
  if (documents) registerDocumentTools(server, documents, tools);
  // list_pull_requests, get_pull_request, get_checks, open_pull_request and comment_on_pull_request (contracts/agents-anywhere.md, "GitHub tools").
  if (github) registerGithubTools(server, github, tools);
  // list_plugins, find_plugin_apis, describe_plugin_api, get_plugin_result and run_plugin_api (contracts/plugins.md, "Agent tools").
  if (plugins) registerPluginTools(server, plugins, tools, gate);
  // change_plugin_rules (contracts/plugins.md, "Asked for in a chat").
  if (pluginRules) registerPluginRuleTool(server, pluginRules, tools);
  // get_instructions and update_instructions (contracts/agents-anywhere.md, "Instructions").
  if (instructions) registerInstructionTools(server, instructions, tools, gate);
  // remember and recall (contracts/memory.md, "MCP tools"): listed while memory is on.
  if (memory) registerMemoryTools(server, memory, tools);
  // start_helpers, list_helpers, get_helper, get_helper_result, wait_for_helpers, message_helper and stop_helper (contracts/agent-swarms.md).
  if (helpers) registerHelperTools(server, helpers, tools, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // ask_person, ask_to_merge and close_card (contracts/agent-swarms.md, "Asking the person: decision cards").
  if (decisions) registerDecisionTools(server, decisions, tools, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // list_skills, use_skill, save_skill and delete_skill (contracts/skills.md, "Using a skill").
  if (skills) registerSkillTools(server, skills.toolset, tools, skills.saves);
  // propose_plan (contracts/agent-runs.md, "Plan first"): its card is the ask, so the gate lets it through.
  if (plans) registerPlanTools(server, plans, tools, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // web_search and web_fetch (contracts/web-tools.md): listed while the server has a web service.
  if (web) registerWebTools(server, web, tools, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // The built-in lookups (contracts/lookups.md, "MCP tools"): each one on and available, a tool of its own.
  if (lookups) registerLookupTools(server, lookups.toolset, tools, lookups.listed, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // generate_image (contracts/model-routing.md, "Images"): listed while the workspace can use an image model.
  if (images) registerImageTools(server, images, tools, (error) => logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  // The tools as they run once allowed: check_approval runs a card's call through these, once.
  const ungated = Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, tool.handler as unknown as ToolHandler]));
  // A call whose input can't be right is refused before any rule or card.
  if (gate) applyGate(tools, gate, { write_file: writeContentProblem });
  if (local) registerCheckApproval(server, local.checkApproval, ungated);
  return server;
}

type ToolHandler = (args: Record<string, unknown>, ctx: ServerContext) => CallToolResult | InputRequiredResult | Promise<CallToolResult | InputRequiredResult>;

/**
 * check_approval for a local session: holds again like the call did, then answers the card's call
 * (run now, exactly as it was asked, once), the refusal, `waiting` again, or that it expired.
 */
export type CheckApproval = (
  approvalId: string,
  run: (tool: string, args: Record<string, unknown>) => Promise<CallToolResult | InputRequiredResult>,
  ctx: ServerContext,
) => Promise<CallToolResult>;

function registerCheckApproval(server: McpServer, check: CheckApproval, tools: Record<string, ToolHandler>): void {
  server.registerTool(
    CHECK_APPROVAL_TOOL,
    {
      title: 'Check an approval',
      description:
        'Waits for the answer to an approval card a call of yours made (its approvalId came back with status "waiting"). ' +
        'When the person allowed it, the call runs now and this answers its result; otherwise it says they said no, ' +
        "that nobody answered in time, or that it's still waiting. Don't call the original tool again.",
      inputSchema: { approvalId: z.string().uuid().describe('The approvalId from the "waiting" answer.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ approvalId }, ctx) => {
      try {
        return await check(
          approvalId,
          async (tool, args) => {
            const handler = tools[tool];
            if (!handler) return { isError: true, content: [{ type: 'text', text: `${tool} isn't a tool here any more, so it did not run.` }] };
            return handler(args, ctx);
          },
          ctx,
        );
      } catch (error) {
        if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
        logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
        return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
      }
    },
  );
}

// --- task tools ------------------------------------------------------------------------------

/** Runs a task tool and returns its result as JSON. Problems the agent can fix are tool errors. */
async function runTask(tasks: () => TaskToolset, call: (tools: TaskToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await call(tasks()))] };
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const taskId = z.string().regex(new RegExp(TASK_ID_PATTERN), 'A task ID looks like MKT-12').describe('The task ID, such as MKT-12');
const team = z.string().min(1).max(100).describe('Team name or key, such as Marketing or MKT');
const project = z.string().min(1).max(200).describe('Project name, such as Spring launch');
const taskStatus = z.enum(TASK_STATUSES);
const taskPriority = z.enum(TASK_PRIORITIES);
/** A person or an agent as a tool takes them. TaskTools reads what isn't an ID or "me" as a member's name (tasks/lib/person-name.ts). */
const someone = z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/, 'A name is one line');
const ASSIGNEE =
  'Who works on it: a member by name (Sam Taylor, or Sam when only one person is called that), "user:<id>", "agent:<id>" or "me". ' +
  "To give it to the person you work for, use their name. 'me' is you, the agent.";
const REVIEWER = 'Who looks at the work and approves it: a member by name, or "user:<id>". A person, never an agent.';
const assignee = someone.describe(ASSIGNEE);
const title = z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/, 'A title is one line');
/** How to name other items in what people read on a task: the app draws these as links. */
const NAME_ITEMS = "Link files, folders, designs, projects and chats you name with their url: [plan.md](url). A task's ID (MKT-12) becomes a link by itself.";
const description = z.string().max(100_000).describe(`Markdown. ${NAME_ITEMS}`);
const labels = z.array(z.string().trim().min(1).max(50).regex(/^[^,\r\n]+$/, 'No commas in labels')).max(20);
const date = z.string().refine(isIsoDate, 'Use a date such as 2026-12-04').describe('YYYY-MM-DD');
const reviewer = someone.describe(REVIEWER);
const design = z
  .string()
  .refine((value) => readDesignPath(value) !== null, 'Use the path of a design folder, such as /Marketing/Projects/Spring launch/Social posts')
  .describe('The design the task tracks: the path of its folder (it holds design.json)');
const designPaths = z
  .array(z.string().refine((value) => readDesignPath(value) !== null, 'Use the path of a design folder, such as /Marketing/projects/Spring launch/Social posts'))
  .min(1)
  .max(20);

function registerTaskTools(server: McpServer, tasks: () => TaskToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_tasks = server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'Tasks by team, project, status, assignee or due date, in board order (by status, then rank). Each has its ID, properties and file path.',
      inputSchema: {
        team: team.optional(),
        project: project.optional(),
        status: z.array(taskStatus).max(6).optional().describe('Only these statuses.'),
        assignee: someone.optional().describe('Whose tasks: a member by name, "user:<id>", "agent:<id>", "me" (you, the agent) or "none".'),
        dueBy: date
          .optional()
          .describe('YYYY-MM-DD: tasks due on that day or before it. The app\'s "Due this week" is open tasks due by Sunday, late ones included.'),
        query: z.string().min(1).max(200).optional().describe('Text in the ID, title or description.'),
        limit: z.number().int().min(1).max(200).optional().describe('At most this many tasks, 1–200. Default 50.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTask(tasks, (tools) => tools.list(args)),
  );

  tools.get_task = server.registerTool(
    'get_task',
    {
      title: 'Get a task',
      description:
        "One task with its description, properties, linked designs (`designs`, their folders' paths) and recent activity. Its version is update_task's baseVersion.",
      inputSchema: { id: taskId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTask(tasks, (tools) => tools.get(args)),
  );

  tools.create_task = server.registerTool(
    'create_task',
    {
      title: 'Create a task',
      description:
        "Creates a task in a team, or in one of its projects. It gets the team's next ID (such as MKT-13) and a file in the tasks/ folder.",
      inputSchema: {
        team,
        project: project.optional().describe('A project in the team. Without one, the task goes in the team folder.'),
        title,
        description: description.optional(),
        status: taskStatus.optional().describe('Default todo.'),
        priority: taskPriority.optional().describe('Default none.'),
        assignee: assignee.optional(),
        labels: labels.optional(),
        due: date.optional(),
        reviewer: reviewer.optional(),
        design: design.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => runTask(tasks, (tools) => tools.create(args)),
  );

  tools.update_task = server.registerTool(
    'update_task',
    {
      title: 'Update a task',
      description:
        'Changes a task (status, assignee, priority, title, description, labels, due date, reviewer, design), links or unlinks designs, and can add a comment. ' +
        "Take a task yourself (assignee 'me') when you do its work. " +
        'When the work is done and someone should look, set it to in_review and name them as reviewer: the person you work for, unless they named someone else. ' +
        'Pass baseVersion, the version from get_task: if someone changed the task after it, nothing is saved and the error says so.',
      inputSchema: {
        id: taskId,
        status: taskStatus.optional(),
        assignee: assignee.nullable().optional().describe(`${ASSIGNEE} null unassigns.`),
        priority: taskPriority.optional(),
        title: title.optional(),
        description: description.optional().describe(`The whole new description, in Markdown. ${NAME_ITEMS}`),
        labels: labels.optional().describe('Replaces the labels.'),
        due: date.nullable().optional().describe('YYYY-MM-DD; null clears it.'),
        reviewer: reviewer.nullable().optional().describe(`${REVIEWER} null clears it.`),
        design: design.nullable().optional().describe('The path of a design folder; null clears it.'),
        linkDesigns: designPaths.optional().describe("Designs to link to the task: their folders' paths. A design can be linked to many tasks."),
        unlinkDesigns: designPaths.optional().describe("Linked designs to unlink: their folders' paths."),
        comment: z.string().trim().min(1).max(20_000).optional().describe(`A comment to add, such as what you did, in Markdown. ${NAME_ITEMS}`),
        baseVersion: version.optional().describe('The version you based the change on.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => runTask(tasks, (tools) => tools.update(args)),
  );

  tools.next_task = server.registerTool(
    'next_task',
    {
      title: 'Next task',
      description:
        'The next task assigned to you: your task in progress, else your most urgent To do. ' +
        'Set its status to in_progress with update_task when you start, and to in_review when you are done.',
      inputSchema: { team: team.optional(), project: project.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTask(tasks, (tools) => tools.next(args)),
  );
}
