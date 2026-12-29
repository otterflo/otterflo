// The gate for a local session (contracts/agents-anywhere.md, "Rules", "Asking", "Waiting"): an
// agent signed in with OAuth, or a client with an API key, follows its person's rules as a chat run
// they started would. Off is off; Allowed runs; Ask makes a card. A 2026-07-28 client that can draw
// a form answers it in the terminal (multi round-trip: `input_required`, then the retry with the
// answer); one that can open a link gets the card's page; any other call waits on the card, with
// progress, then answers `waiting` for check_approval.
import { type CallToolResult, type InputRequiredResult, inputRequired, inputResponse, type ServerContext } from '@modelcontextprotocol/server';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool, ruleKeyOf } from '../../tool-rules/lib/tool-catalog.js';
import type { LocalOutcome, LocalSession, McpApprovalsService } from '../services/mcp-approvals.service.js';
import { approvalTitle, type CardText } from './approval-text.js';
import {
  agentLabel,
  callDigest,
  type ClientMeta,
  DECISION_SCHEMA,
  decisionFrom,
  deniedResult,
  expiredResult,
  nobodyAnsweringResult,
  waitingResult,
} from './local-session.js';
import { type CallRules, offUnder, type ToolGate } from './tool-gate.js';

/** What a 2026-07-28 retry carries back: the card, and a hash of the call it was made for. */
export interface CardState {
  approvalId: string;
  digest: string;
  expiresAt: number;
}

/** The SDK's signed `requestState` (`createRequestStateCodec`), as this gate uses it. */
export interface CardStateCodec {
  mint(state: CardState, ctx: ServerContext): Promise<string>;
}

const toolError = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] });

export function localOffMessage(tool: string): string {
  return `${tool} is turned off for you in this workspace, so it can't be used here. Carry on without it.`;
}

export class LocalToolGate implements ToolGate {
  constructor(
    private readonly options: {
      session: LocalSession;
      /** The person's rules now, with the connection's mode applied (a key's: the default, Auto). */
      rules: Record<string, ToolRuleValue>;
      /** Those rules read again, once a card was answered: a tool turned off while it waited stays off. */
      rulesNow?: () => Promise<Record<string, ToolRuleValue>>;
      approvals: McpApprovalsService;
      /** Aborts when the agent hangs up. */
      signal: AbortSignal;
      era: 'legacy' | 'modern';
      /** What a 2026-07-28 client declared it can draw. 2025-11-25 clients: nothing. */
      client: Pick<ClientMeta, 'form' | 'url'>;
      codec: CardStateCodec;
      /** The card's own page, `<WEB_URL>/w/<slug>/approvals/<approvalId>`. */
      cardUrl: (approvalId: string) => string;
      /**
       * A card's words from more than the call's input (delete_chat names its chat): null keeps the
       * usual words; `refused` lets the call through to answer its own refusal (no such chat, or one
       * the person may not delete), as there is nothing to ask the person.
       */
      describe?: (tool: string, args: Record<string, unknown>) => Promise<CardText | 'refused' | null>;
      /** Calls whose rule isn't their tool's plain rule (CallRule): the helper tools', a routine's raise. */
      callRules?: CallRules;
      /** Hears which card let a call through, with the call's own arguments: a routine's raise goes as far as its card said. */
      onAnswered?: (args: Record<string, unknown>, answered: { by: string; approvalId: string }) => void;
    },
  ) {}

  isOff(tool: string): boolean {
    return offUnder(this.options.rules, tool);
  }

  /** The refusal of a tool that is off by now, for a call its card let through: Off holds over a yes from before it. */
  async offByNow(tool: string): Promise<CallToolResult | null> {
    const { rules, rulesNow } = this.options;
    return offUnder(rulesNow ? await rulesNow() : rules, tool) ? toolError(localOffMessage(tool)) : null;
  }

  async check(tool: string, readOnly: boolean, args: Record<string, unknown>, call?: ServerContext): Promise<CallToolResult | InputRequiredResult | null> {
    const special = (await this.options.callRules?.(tool, args, this.options.rules)) ?? null;
    if (special?.refusal) return special.refusal;
    let rule = special?.rule ?? ruleForTool(ruleKeyOf(tool), this.options.rules, readOnly);
    if (rule === 'off') return toolError(localOffMessage(tool));
    if (rule === 'allowed' && special?.alwaysAsk) rule = 'ask';
    if (rule === 'allowed') return null;

    const { session, approvals } = this.options;
    const digest = callDigest(tool, args);
    const state = (call?.mcpReq.requestState?.() ?? null) as CardState | null;
    if (state) return this.passed(tool, args, state.approvalId, await this.answered(tool, digest, state, call!, special?.alwaysAsk === true));

    const text = special?.card ?? (await this.options.describe?.(tool, args)) ?? null;
    // Nothing to ask about (delete_chat on a chat that isn't there, or isn't theirs to delete): the tool refuses it itself.
    if (text === 'refused') return null;
    if (await approvals.nobodyAnswering(session)) return nobodyAnsweringResult(agentLabel(session.agent), tool);
    const card = await approvals.createLocalCard(session, tool, args, digest, text);
    const modern = this.options.era === 'modern' && call;
    if (modern && this.options.client.form) {
      return inputRequired({
        inputRequests: { approval: inputRequired.elicit({ message: `Otterflo: ${text?.title ?? approvalTitle(tool, args)}? (${tool})`, requestedSchema: DECISION_SCHEMA as never }) },
        requestState: await this.options.codec.mint({ approvalId: card.approvalId, digest, expiresAt: card.expiresAt.getTime() }, call),
      });
    }
    if (modern && this.options.client.url) {
      return inputRequired({
        inputRequests: { card: inputRequired.elicitUrl({ message: 'Otterflo needs you to approve this on the card.', url: this.options.cardUrl(card.approvalId) }) },
        requestState: await this.options.codec.mint({ approvalId: card.approvalId, digest, expiresAt: card.expiresAt.getTime() }, call),
      });
    }
    return this.passed(tool, args, card.approvalId, await this.hold(tool, card.approvalId, card.expiresAt, call));
  }

  /** What a card's answer comes to: null lets the call through, once whoever needs it heard on which card. */
  private async passed(tool: string, args: Record<string, unknown>, approvalId: string, answer: CallToolResult | null): Promise<CallToolResult | null> {
    const refused = answer ?? (await this.offByNow(tool));
    if (!refused) this.options.onAnswered?.(args, { by: this.options.session.userId, approvalId });
    return refused;
  }

  /**
   * A 2026-07-28 retry: the terminal's answer to the form, or "I opened the card" for the link. On a
   * call that asks every time, Always allow counts as Allow once and saves no rule.
   */
  private async answered(tool: string, digest: string, state: CardState, call: ServerContext, everyTime: boolean): Promise<CallToolResult | null> {
    // The SDK checked the signature; the answer lets exactly the call it was made for through.
    if (state.digest !== digest) return toolError(`That answer was for another call. Call ${tool} again as it was asked, or without the answer to ask again.`);
    const form = inputResponse(call.mcpReq.inputResponses, 'approval');
    if (form.kind === 'elicit') {
      const decision = decisionFrom(form as { action?: unknown; content?: unknown });
      if (!decision) return toolError('That answer said neither allow nor deny. Call the tool again to ask again.');
      const answer = everyTime && decision.decision === 'always_allow' ? { ...decision, decision: 'allow_once' as const } : decision;
      return this.result(tool, await this.options.approvals.answerLocal(this.options.session, state.approvalId, answer), call);
    }
    // The page was opened, or the client didn't answer at all: wait for the card.
    return this.hold(tool, state.approvalId, new Date(state.expiresAt), call);
  }

  private async hold(tool: string, approvalId: string, expiresAt: Date, call?: ServerContext): Promise<CallToolResult | null> {
    const outcome = await this.options.approvals.holdLocal({
      session: this.options.session,
      approvalId,
      expiresAt,
      signal: this.options.signal,
      progress: progressFor(call, this.options.session.personName),
    });
    return this.result(tool, outcome, call);
  }

  private result(tool: string, outcome: LocalOutcome, _call?: ServerContext): CallToolResult | null {
    switch (outcome.status) {
      case 'allowed':
        return null;
      case 'denied':
        return deniedResult(tool, outcome.message);
      case 'waiting':
        return waitingResult({ approvalId: outcome.approvalId, person: this.options.session.personName, tool, expiresAt: outcome.expiresAt });
      case 'used':
        return toolError(`That approval let one call through already. Call ${tool} again to ask again.`);
      case 'gone':
        return toolError(`The call was ended before anyone answered, so ${tool} did not run.`);
      default:
        return expiredResult(tool);
    }
  }
}

/** Progress every 15 seconds while a call waits, when the client sent a `progressToken`. */
export function progressFor(call: ServerContext | undefined, person: string): ((elapsedSeconds: number) => Promise<void>) | undefined {
  const token = call?.mcpReq._meta?.progressToken;
  if (!call || token === undefined) return undefined;
  return async (elapsed) => {
    await call.mcpReq.notify({
      method: 'notifications/progress',
      params: { progressToken: token, progress: elapsed, message: `Waiting for ${person} to answer the approval card` },
    });
  };
}
