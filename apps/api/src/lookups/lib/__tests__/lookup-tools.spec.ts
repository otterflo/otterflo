import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer, type RegisteredTool } from '@modelcontextprotocol/server';
import { LOOKUPS, lookupById } from '@otterflo/lookups';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import { anyOfProblem, checkLookupInput, LOOKUP_ENTRIES, LOOKUP_TOOL_NAMES, lookupInputSchema, type LookupToolset, registerLookupTools } from '../lookup-tools.js';

const entry = (id: string) => lookupById(id)!;

describe('the catalog as zod (contracts/lookups.md, "The input schema subset")', () => {
  it('turns every entry into a zod object with z.fromJSONSchema', () => {
    for (const one of LOOKUPS) {
      const schema = lookupInputSchema(one);
      expect(Object.keys(schema.shape).sort(), one.id).toEqual(Object.keys(one.input.properties).sort());
    }
  });

  it('fills defaults, keeps bounds and refuses unknown inputs', () => {
    expect(checkLookupInput(entry('news_search'), { query: 'acme launch' })).toEqual({ input: { query: 'acme launch', country: 'us', language: 'en', limit: 10 } });
    expect(checkLookupInput(entry('news_search'), { query: 'acme', limit: 51 })).toMatchObject({ problem: expect.stringMatching(/^limit: /) });
    expect(checkLookupInput(entry('news_search'), { query: '' })).toMatchObject({ problem: expect.stringMatching(/^query: /) });
    expect(checkLookupInput(entry('news_search'), { query: 'acme', since: 'yesterday' })).toMatchObject({ problem: expect.stringMatching(/^since: /) });
    expect(checkLookupInput(entry('news_search'), { query: 'acme', sort: 'top' })).toMatchObject({ problem: expect.any(String) });
    expect(checkLookupInput(entry('site_crawl'), { url: 'not a url' })).toMatchObject({ problem: expect.stringMatching(/^url: /) });
    expect(checkLookupInput(entry('company_lookup'), {})).toMatchObject({ problem: expect.stringMatching(/^company: /) });
  });

  it('checks "at least one of" groups', () => {
    expect(anyOfProblem(entry('person_lookup'), { name: 'Alex Morgan' })).toBe('Give at least one of: email, profileUrl or name with company.');
    expect(anyOfProblem(entry('person_lookup'), { name: 'Alex Morgan', company: 'acme.example' })).toBeNull();
    expect(anyOfProblem(entry('person_lookup'), { email: 'alex@acme.example' })).toBeNull();
    expect(checkLookupInput(entry('people_search'), { limit: 5 })).toMatchObject({ problem: expect.stringMatching(/^Give at least one of: title, company/) });
    expect(checkLookupInput(entry('people_search'), { seniority: [] })).toMatchObject({ problem: expect.any(String) });
    expect(checkLookupInput(entry('people_search'), { title: 'cto' })).toMatchObject({ input: { title: 'cto', limit: 10 } });
    expect(anyOfProblem(entry('company_lookup'), {})).toBeNull();
  });

  it("refuses unknown inputs on an entry with \"at least one of\" groups too (z.fromJSONSchema alone would let them through)", () => {
    expect(entry('person_lookup').input.anyOf).toBeDefined();
    expect(checkLookupInput(entry('person_lookup'), { email: 'alex@acme.example', extra: true })).toMatchObject({ problem: expect.any(String) });
    expect(lookupInputSchema(entry('person_lookup')).safeParse({ name: 'Alex Morgan' }).success).toBe(true);
    expect(checkLookupInput(entry('person_lookup'), { name: 'Alex Morgan' })).toEqual({ problem: 'Give at least one of: email, profileUrl or name with company.' });
  });

  it('serves every lookup but the web tools', () => {
    expect(LOOKUP_ENTRIES).toHaveLength(48);
    expect(LOOKUP_TOOL_NAMES).not.toContain('web_search');
    expect(LOOKUP_TOOL_NAMES).toContain('company_lookup');
  });
});

describe('the lookups on the MCP server', () => {
  async function connected(toolset: LookupToolset, listed = [entry('company_lookup'), entry('news_search'), entry('web_search')]) {
    const server = new McpServer({ name: 'otterflo', version: '0' }, { capabilities: { tools: {} } });
    const tools: Record<string, RegisteredTool> = {};
    const errors: unknown[] = [];
    registerLookupTools(server, () => toolset, tools, listed, (error) => errors.push(error));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    return { client, tools, errors };
  }

  it('lists each listed lookup as a read-only, open-world tool from its entry, never the web tools', async () => {
    const { client, tools } = await connected({ call: async () => ({}) });
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name)).toEqual(['company_lookup', 'news_search']);
    expect(Object.keys(tools)).toEqual(['company_lookup', 'news_search']);
    const company = listed[0]!;
    expect(company).toMatchObject({ title: 'Look up a company', description: entry('company_lookup').description, annotations: { readOnlyHint: true, openWorldHint: true } });
    expect(company.inputSchema).toMatchObject({ type: 'object', required: ['company'], properties: { company: { type: 'string' }, brand: { type: 'boolean', default: true } } });
    await client.close();
  });

  it("answers the toolset's answer as one JSON text block, and refusals as tool errors with their code", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const toolset: LookupToolset = {
      call: async (lookup, input) => {
        calls.push([lookup, input]);
        if (input.company === 'refused') throw new ToolError("That lookup couldn't run with those inputs: company: too long", 'invalid');
        if (input.company === 'budget') throw new AppError('budget_spent', "Alex Morgan's budget for December is used up.", 403);
        if (input.company === 'boom') throw new Error('boom');
        return { company: { name: 'Acme' }, found: true, nextCursor: null, costCents: 2, note: 'n' };
      },
    };
    const { client, errors } = await connected(toolset);
    const answer = await client.callTool({ name: 'company_lookup', arguments: { company: 'acme.example' } });
    expect(JSON.parse((answer.content as Array<{ text: string }>)[0]!.text)).toEqual({ company: { name: 'Acme' }, found: true, nextCursor: null, costCents: 2, note: 'n' });
    // The SDK fills the schema's defaults before the toolset sees the call.
    expect(calls[0]).toEqual(['company_lookup', { company: 'acme.example', brand: true }]);
    expect(await client.callTool({ name: 'company_lookup', arguments: { company: 'refused' } })).toMatchObject({ isError: true, _meta: { otterflo: { error: 'invalid' } } });
    expect(await client.callTool({ name: 'company_lookup', arguments: { company: 'budget' } })).toMatchObject({ isError: true, _meta: { otterflo: { error: 'budget' } } });
    expect(await client.callTool({ name: 'company_lookup', arguments: { company: 'boom' } })).toMatchObject({ isError: true, content: [{ text: 'Something went wrong. Try again.' }] });
    expect(errors).toHaveLength(1);
    // An unknown input is refused by the schema before the toolset.
    const before = calls.length;
    expect((await client.callTool({ name: 'company_lookup', arguments: { company: 'acme.example', extra: 1 } })).isError).toBe(true);
    expect(calls).toHaveLength(before);
    await client.close();
  });
});
