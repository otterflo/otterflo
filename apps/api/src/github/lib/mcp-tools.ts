// The GitHub tools on the MCP server (contracts/agents-anywhere.md, "GitHub tools"): pull requests
// and checks of the mounted repos, for every caller. The three reads and watching are allowed by
// default; commenting on a pull request asks, and opening one asks unless it is from the caller's
// own conversation's branch (the tool catalog's `git` group, contracts/github.md, "The push rule").
import { Logger } from '@nestjs/common';
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';

const logger = new Logger('GithubTools');

/** Which repo: `repo` as `owner/name`, or `path`, its folder (or a path inside it). */
export interface RepoTarget {
  repo?: string;
  path?: string;
}

export interface GithubToolset {
  listPulls(input: RepoTarget & { state?: 'open' | 'closed' | 'all'; branch?: string }): Promise<unknown>;
  getPull(input: RepoTarget & { number: number }): Promise<unknown>;
  checks(input: RepoTarget & { ref: string }): Promise<unknown>;
  openPull(input: RepoTarget & { branch: string; base?: string; title: string; body?: string; draft?: boolean }): Promise<unknown>;
  comment(input: RepoTarget & { number: number; body: string }): Promise<unknown>;
  watch(input: RepoTarget & { number: number; on: boolean }): Promise<unknown>;
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

async function runTool(open: () => GithubToolset, call: (tools: GithubToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return json(await call(open()));
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const repo = z.string().min(3).max(200).optional().describe('The repo as owner/name, such as acme/site.');
const path = z.string().min(1).max(4096).optional().describe("Or the repo's folder in the workspace, such as /Engineering/site.");
const number = z.number().int().min(1).describe('The pull request number.');
const branch = z.string().min(1).max(250);

export function registerGithubTools(server: McpServer, github: () => GithubToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_pull_requests = server.registerTool(
    'list_pull_requests',
    {
      title: 'List pull requests',
      description: 'Pull requests of a repo mounted in a folder you can open, newest first (at most 50), with their branch, head commit and linked task.',
      inputSchema: {
        repo,
        path,
        state: z.enum(['open', 'closed', 'all']).optional().describe('Default open.'),
        branch: branch.optional().describe('Only pull requests from this branch.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => runTool(github, (tools) => tools.listPulls(args)),
  );

  tools.get_pull_request = server.registerTool(
    'get_pull_request',
    {
      title: 'Get a pull request',
      description: "One pull request, with the checks on its head commit and its linked task.",
      inputSchema: { repo, path, number },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => runTool(github, (tools) => tools.getPull(args)),
  );

  tools.get_checks = server.registerTool(
    'get_checks',
    {
      title: 'Get checks',
      description: 'The checks (CI) on a branch or commit of a mounted repo.',
      inputSchema: { repo, path, ref: branch.describe('A branch or commit.') },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => runTool(github, (tools) => tools.checks(args)),
  );

  tools.open_pull_request = server.registerTool(
    'open_pull_request',
    {
      title: 'Open a pull request',
      description:
        "Opens a pull request from a branch already on GitHub (pushed by your git, or by a run) into base, by default the repo's default branch. " +
        'It opens as the Otterflo App, with a footer naming you and the person you work for. A branch with one open already answers that one.',
      inputSchema: {
        repo,
        path,
        branch: branch.describe('The branch with the changes.'),
        base: branch.optional().describe("The branch it goes into. Default: the repo's default branch."),
        title: z.string().trim().min(1).max(250),
        body: z.string().max(60_000).optional().describe('Markdown.'),
        draft: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args) => runTool(github, (tools) => tools.openPull(args)),
  );

  tools.comment_on_pull_request = server.registerTool(
    'comment_on_pull_request',
    {
      title: 'Comment on a pull request',
      description: 'Adds a comment to a pull request, as the Otterflo App, with a footer naming you and the person you work for.',
      inputSchema: { repo, path, number, body: z.string().trim().min(1).max(60_000).describe('Markdown.') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args) => runTool(github, (tools) => tools.comment(args)),
  );

  tools.watch_pull_request = server.registerTool(
    'watch_pull_request',
    {
      title: 'Watch a pull request',
      description:
        "Turns watching of your conversation's pull request on or off. A watched pull request wakes this conversation when a check fails, " +
        'when someone reviews or comments on it, or when it conflicts with its base branch. Pull requests Otterflo opened are watched from the start.',
      inputSchema: { repo, path, number, on: z.boolean().describe('true to watch, false to stop.') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runTool(github, (tools) => tools.watch(args)),
  );
}
