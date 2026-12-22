import { describe, expect, it } from 'vitest';
import {
  answerableLookups,
  apiGroups,
  API_ITEMS,
  builtInApis,
  categoryTitle,
  commonRule,
  connectedStatus,
  connectWays,
  countsAsConnected,
  lookupsAnsweredBy,
  MARKETPLACE_CATEGORIES,
  marketplaceCategoryOf,
  marketplaceName,
  popularProviders,
  providerMadeBy,
  providerSummary,
  toolTitle,
} from '../marketplace.js';

describe('marketplace categories', () => {
  it('puts each provider of the table in its category, and anything else in Other', () => {
    expect(marketplaceCategoryOf('hubspot')).toBe('sales_crm');
    expect(marketplaceCategoryOf('imap')).toBe('communication');
    expect(marketplaceCategoryOf('postgres')).toBe('data_analytics');
    expect(marketplaceCategoryOf('github')).toBe('developer_tools');
    expect(marketplaceCategoryOf('sample-app')).toBe('other');
  });

  it('takes a category the connect service gives only when the table knows it', () => {
    expect(marketplaceCategoryOf('acme-crm', 'sales_crm')).toBe('sales_crm');
    expect(marketplaceCategoryOf('acme-crm', 'dev_and_chat')).toBe('other');
    expect(marketplaceCategoryOf('notion', 'payments')).toBe('files_documents');
  });

  it('titles categories with slashes, the lookups their own way', () => {
    expect(MARKETPLACE_CATEGORIES.map((category) => category.title)).toContain('Projects/Tasks');
    expect(categoryTitle('finance_accounting')).toBe('Finance/Accounting');
    expect(categoryTitle('lookups')).toBe('Built-in Lookups');
    expect(categoryTitle('nope')).toBe('Other');
  });

  it('names providers as people know them, and says who makes them', () => {
    expect(marketplaceName('hubspot')).toBe('HubSpot');
    expect(marketplaceName('sample-app')).toBeNull();
    expect(providerSummary('hubspot', 'sales_crm')).toBe('CRM and marketing');
    expect(providerSummary('sample-app', 'other')).toBe('Other');
    expect(providerMadeBy('google-drive', 'Google Drive')).toBe('Google');
    expect(providerMadeBy('imap', 'Email (IMAP)')).toBeNull();
    expect(providerMadeBy('sample-app', 'Sample App')).toBe('Sample App');
  });
});

describe('lookups a provider answers instead', () => {
  it('lists the contract’s answerProviders, with titles', () => {
    expect(lookupsAnsweredBy('hubspot')).toEqual(['company_lookup', 'person_lookup', 'people_search', 'company_search']);
    expect(lookupsAnsweredBy('notion')).toEqual([]);
    expect(answerableLookups('hootsuite')[0]).toEqual({ lookup: 'social_profile', title: 'Look up a profile', category: 'social' });
  });

  it('gives a copy each time', () => {
    lookupsAnsweredBy('shopify').push('x');
    expect(lookupsAnsweredBy('shopify')).toEqual(['product_lookup', 'store_catalog']);
  });
});

describe('connectWays', () => {
  it('lets app accounts be shared or each person’s, and keeps GitHub and databases one for the workspace', () => {
    expect(connectWays({ kind: 'account', authMethods: ['oauth'] })).toEqual({ modes: ['shared', 'each_person'], signIn: 'provider' });
    expect(connectWays({ kind: 'account', authMethods: ['api_key'] }).signIn).toBe('key');
    expect(connectWays({ kind: 'account', authMethods: ['credentials'] }).signIn).toBe('form');
    expect(connectWays({ kind: 'github', authMethods: ['install'] })).toEqual({ modes: ['shared'], signIn: 'install' });
    expect(connectWays({ kind: 'database', authMethods: ['credentials'] })).toEqual({ modes: ['shared'], signIn: 'form' });
  });
});

describe('apiGroups', () => {
  const item = (n: number, writes: boolean, rule: 'allowed' | 'ask' | 'off') => ({ api: `x.${n}`, title: `X ${n}`, rule, writes });

  it('splits reads from changes, with totals and the first 20 unless all', () => {
    const items = [...Array.from({ length: 25 }, (_, n) => item(n, false, 'allowed')), item(99, true, 'ask'), item(98, true, 'off'), item(97, true, 'ask')];
    const some = apiGroups(items, false);
    expect(some.reads.total).toBe(25);
    expect(some.reads.items).toHaveLength(API_ITEMS);
    expect(some.reads.rule).toBe('allowed');
    expect(some.changes).toEqual({ total: 3, rule: 'ask', items: [{ api: 'x.99', title: 'X 99', rule: 'ask' }, { api: 'x.98', title: 'X 98', rule: 'off' }, { api: 'x.97', title: 'X 97', rule: 'ask' }] });
    expect(apiGroups(items, true).reads.items).toHaveLength(25);
  });

  it('falls back to each group’s usual rule when it is empty, and breaks ties toward the stricter', () => {
    const none = apiGroups([], false);
    expect(none.reads.rule).toBe('allowed');
    expect(none.changes.rule).toBe('ask');
    expect(commonRule([item(1, true, 'ask'), item(2, true, 'allowed')], 'ask')).toBe('ask');
  });

  it('lists GitHub’s and a database’s tools in words', () => {
    expect(toolTitle('list_pull_requests')).toBe('List pull requests');
    const github = builtInApis('github');
    expect(github.filter((api) => !api.writes).every((api) => api.rule === 'allowed')).toBe(true);
    expect(github.filter((api) => api.writes).every((api) => api.rule === 'ask')).toBe(true);
    expect(builtInApis('database').every((api) => !api.writes)).toBe(true);
  });
});

describe('popularProviders', () => {
  it('keeps what is connected or requested, by calls, then requests, at most six', () => {
    const rows = [
      { provider: 'a', name: 'A', connected: 1, openRequests: 0, calls30d: 3 },
      { provider: 'b', name: 'B', connected: 0, openRequests: 2, calls30d: 0 },
      { provider: 'c', name: 'C', connected: 0, openRequests: 0, calls30d: 50 },
      { provider: 'd', name: 'D', connected: 1, openRequests: 0, calls30d: 9 },
      { provider: 'e', name: 'E', connected: 0, openRequests: 1, calls30d: 0 },
      ...['f', 'g', 'h'].map((provider) => ({ provider, name: provider.toUpperCase(), connected: 1, openRequests: 0, calls30d: 0 })),
    ];
    expect(popularProviders(rows)).toEqual(['d', 'a', 'b', 'e', 'f', 'g']);
  });
});

describe('connectedStatus', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

  it('puts a reconnect first', () => {
    expect(connectedStatus({ needsReconnect: true, lastCallAt: daysAgo(1), connectedAt: daysAgo(90), tracksCalls: true }, now)).toBe('needs_attention');
  });

  it('calls something unused after 30 days without a call, never something newer', () => {
    expect(connectedStatus({ needsReconnect: false, lastCallAt: daysAgo(31), connectedAt: daysAgo(90), tracksCalls: true }, now)).toBe('unused');
    expect(connectedStatus({ needsReconnect: false, lastCallAt: null, connectedAt: daysAgo(40), tracksCalls: true }, now)).toBe('unused');
    expect(connectedStatus({ needsReconnect: false, lastCallAt: null, connectedAt: daysAgo(3), tracksCalls: true }, now)).toBe('connected');
    expect(connectedStatus({ needsReconnect: false, lastCallAt: daysAgo(2), connectedAt: daysAgo(90), tracksCalls: true }, now)).toBe('connected');
  });

  it('leaves GitHub and databases connected: their calls aren’t counted here', () => {
    expect(connectedStatus({ needsReconnect: false, lastCallAt: null, connectedAt: daysAgo(90), tracksCalls: false }, now)).toBe('connected');
  });
});

describe('countsAsConnected', () => {
  it('leaves a disconnected account out, and keeps one that needs reconnecting', () => {
    expect(countsAsConnected({ status: 'connected' })).toBe(true);
    expect(countsAsConnected({ status: 'needs_reconnect' })).toBe(true);
    expect(countsAsConnected({ status: 'disconnected' })).toBe(false);
  });

  it('keeps GitHub and databases whatever their state', () => {
    for (const status of ['suspended', 'untested', 'ready', 'warning', 'refused', 'unreachable']) expect(countsAsConnected({ status })).toBe(true);
  });
});
