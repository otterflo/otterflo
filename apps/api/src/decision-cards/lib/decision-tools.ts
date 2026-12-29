// Decision cards on the MCP server (contracts/agent-swarms.md, "Asking the person: decision cards"):
// a run asks its person a question with buttons (`ask_person`), asks to merge a pull request
// (`ask_to_merge`), or closes its own card (`close_card`). The call answers at once: the run ends
// its turn when it has nothing else to do, and the person's answer comes back as their message,
// which wakes it. For runs only. Framework-free but for the MCP SDK and zod.
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MAX_ABOUT_TEXT } from '../../chats/lib/message-about.js';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import {
  type AskPersonInput,
  type AskToMergeInput,
  MAX_IMAGES,
  MAX_KEY_CHARS,
  MAX_LABEL_CHARS,
  MAX_OPTIONS,
  MAX_SUMMARY_CHARS,
  MAX_TITLE_CHARS,
} from './decision-words.js';

/** What the decision tools do for one run (DecisionCardsService). Each answer is sent as JSON. */
export interface DecisionToolset {
  ask(input: AskPersonInput): Promise<unknown>;
  askToMerge(input: AskToMergeInput): Promise<unknown>;
  close(input: { id: string }): Promise<unknown>;
}

export const DECISION_TOOL_NAMES = ['ask_person', 'ask_to_merge', 'close_card'] as const;

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function answer(toolset: () => DecisionToolset, call: (tools: DecisionToolset) => Promise<unknown>, log: (error: unknown) => void): Promise<CallToolResult> {
  try {
    return { content: [json(await call(toolset()))] };
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    log(error);
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]*$/, 'One line');
const cardId = oneLine(MAX_KEY_CHARS).describe('Your id for the card, such as orbit-post: asking again with it replaces the older card, and close_card closes it.');

export function registerDecisionTools(server: McpServer, toolset: () => DecisionToolset, tools: Record<string, RegisteredTool>, log: (error: unknown) => void = () => {}): void {
  tools.ask_person = server.registerTool(
    'ask_person',
    {
      title: 'Ask the person',
      description:
        'Asks the person you work for a question with buttons, in your chat (or your task\'s activity) and their Inbox, instead of a paragraph ending in a question. ' +
        'It answers at once: end your turn when you have nothing else to do, and their choice comes back as their message, "<answer> (on <id>)", which wakes you.',
      inputSchema: {
        id: cardId,
        title: oneLine(MAX_TITLE_CHARS).describe('The question, short: "Publish the Orbit post?"'),
        summary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS).optional().describe('What they need to know to decide, in Markdown.'),
        options: z
          .array(z.object({ label: oneLine(MAX_LABEL_CHARS), primary: z.boolean().optional().describe('The one you suggest.') }))
          .min(1)
          .max(MAX_OPTIONS)
          .describe(`1 to ${MAX_OPTIONS} answers, as buttons.`),
        other: z.boolean().optional().describe('Also lets them write an answer of their own.'),
        images: z
          .array(z.object({ path: z.string().trim().min(1).max(4096).describe('A workspace file they can open.'), alt: z.string().trim().max(200).optional() }))
          .max(MAX_IMAGES)
          .optional(),
        about: z
          .object({
            path: z.string().trim().min(1).max(4096).describe('The workspace file, such as /General/offer.md.'),
            quote: z.string().trim().min(1).max(MAX_ABOUT_TEXT).optional().describe('The words in it, exactly as they stand there.'),
          })
          .optional()
          .describe('The place your question is about: people see the question there too, beside the words.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => answer(toolset, (tools) => tools.ask(args as AskPersonInput), log),
  );

  tools.ask_to_merge = server.registerTool(
    'ask_to_merge',
    {
      title: 'Ask to merge a pull request',
      description:
        'Asks the person you work for to merge a pull request: their card shows its title, checks, files and lines, with Merge and Not yet. ' +
        'Otterflo merges it as its GitHub App only while its head is still headSha and GitHub can merge it. It answers at once: end your turn when you ' +
        'have nothing else to do, and their answer comes back as their message, which wakes you.',
      inputSchema: {
        repo: z.string().trim().min(1).max(200).optional().describe('The repo as owner/name, or give path.'),
        path: z.string().trim().min(1).max(4096).optional().describe("The repo's folder in the workspace, or give repo."),
        number: z.number().int().min(1).describe('The pull request.'),
        headSha: z
          .string()
          .trim()
          .regex(/^[0-9a-f]{40}$/i, "The head commit's full SHA, as get_pull_request answers it")
          .describe('The head commit you checked, as get_pull_request answers it: nothing else is merged.'),
        summary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS).optional().describe('Why it is ready, in Markdown.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args) => answer(toolset, (tools) => tools.askToMerge(args as AskToMergeInput), log),
  );

  tools.close_card = server.registerTool(
    'close_card',
    {
      title: 'Close a card',
      description: 'Closes a card of yours that waits for an answer, when you got the answer another way.',
      inputSchema: { id: cardId.describe("The card's id, as you asked it (an ask_to_merge card's is owner/name#number).") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => answer(toolset, (tools) => tools.close(args as { id: string }), log),
  );
}
